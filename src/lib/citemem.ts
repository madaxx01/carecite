import type {
  BasedOnSnapshot,
  BlockedProposalResult,
  CareFact,
  CareSource,
  FactCategory,
  FactStatus,
  HandoffCard,
  ProposedFactChange,
  SourceOrigin,
  StaleDiffItem,
  VerifiedProposalResult,
} from "./types";

/**
 * Normalize a category + title into a stable CiteMem fact key, e.g. `med:lisinopril`.
 */
export function normalizeFactKey(category: FactCategory, rawKeyOrTitle: string): string {
  const prefixMap: Record<FactCategory, string> = {
    medication: "med",
    allergy: "allergy",
    doctor_order: "order",
    routine: "routine",
    symptom: "symptom",
  };
  const prefix = prefixMap[category];
  const cleaned = rawKeyOrTitle
    .toLowerCase()
    .replace(/^(med|medication|allergy|order|doctor_order|routine|symptom):/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${prefix}:${cleaned || "item"}`;
}

/**
 * CiteMem Invariant #1: Fail-Closed Verbatim Substring Quote Gate.
 * Every stored fact MUST cite an exact character-for-character substring of its source body.
 */
export function verifyVerbatimQuote(
  sourceBody: string,
  evidenceQuote: string
): { ok: true; start: number; end: number } | { ok: false; reason: string } {
  const trimmed = evidenceQuote.trim();
  if (trimmed.length < 4) {
    return {
      ok: false,
      reason: "Evidence quote must be at least 4 characters long.",
    };
  }
  const index = sourceBody.indexOf(evidenceQuote);
  if (index !== -1) {
    return { ok: true, start: index, end: index + evidenceQuote.length };
  }
  // Also allow exact trimmed match (still 100% verbatim substring in sourceBody)
  const trimmedIdx = sourceBody.indexOf(trimmed);
  if (trimmedIdx !== -1) {
    return { ok: true, start: trimmedIdx, end: trimmedIdx + trimmed.length };
  }
  return {
    ok: false,
    reason:
      "Quote does not appear verbatim inside the logged source message. Paraphrases and AI hallucinations are blocked by the CiteMem Quote Gate.",
  };
}

/**
 * Whether a source origin carries clinical authority (doctor, portal, pharmacy, discharge)
 * versus informal family text / caregiver chatter.
 */
export function isClinicalOrigin(origin: SourceOrigin): boolean {
  return (
    origin === "doctor_note" ||
    origin === "portal_summary" ||
    origin === "pharmacy" ||
    origin === "discharge"
  );
}

/**
 * CiteMem Invariant #2: Epistemic Verification Lock.
 * A casual sibling text or tentative guess CANNOT silently overwrite a caregiver-verified
 * clinical order or medication without an explicit caregiver override.
 */
export function checkVerifiedLock(params: {
  existingCurrentFact: CareFact | undefined;
  sourceOrigin: SourceOrigin;
  proposedStatus: FactStatus;
  allowVerifiedOverride?: boolean;
}): { blocked: false } | { blocked: true; reason: string } {
  const { existingCurrentFact, sourceOrigin, proposedStatus, allowVerifiedOverride } = params;
  if (!existingCurrentFact || existingCurrentFact.status !== "verified") {
    return { blocked: false };
  }
  if (allowVerifiedOverride) {
    return { blocked: false };
  }
  const informalSource = !isClinicalOrigin(sourceOrigin);
  const weakProposal = proposedStatus === "tentative";
  if (informalSource || weakProposal) {
    return {
      blocked: true,
      reason: `Verified Lock active on "${existingCurrentFact.title}" (rev ${existingCurrentFact.revision}). Informal caregiver texts or tentative guesses cannot overwrite a verified record without explicit caregiver confirmation.`,
    };
  }
  return { blocked: false };
}

/**
 * Evaluate a batch of proposed changes against CiteMem's fail-closed invariants.
 */
export function evaluateProposals(params: {
  sourceBody: string;
  sourceOrigin: SourceOrigin;
  existingCurrentFacts: CareFact[];
  proposals: ProposedFactChange[];
  allowVerifiedOverride?: boolean;
}): {
  accepted: VerifiedProposalResult[];
  conflicts: VerifiedProposalResult[];
  blocked: BlockedProposalResult[];
} {
  const { sourceBody, sourceOrigin, existingCurrentFacts, proposals, allowVerifiedOverride } =
    params;

  const byKey = new Map<string, CareFact>();
  for (const fact of existingCurrentFacts) {
    if (fact.is_current) {
      byKey.set(fact.fact_key.toLowerCase(), fact);
    }
  }

  const accepted: VerifiedProposalResult[] = [];
  const conflicts: VerifiedProposalResult[] = [];
  const blocked: BlockedProposalResult[] = [];

  for (const raw of proposals) {
    const normalizedKey = normalizeFactKey(raw.category, raw.fact_key || raw.title);
    const proposal: ProposedFactChange = {
      ...raw,
      fact_key: normalizedKey,
      evidence_quote: raw.evidence_quote.trim(),
    };

    const quoteCheck = verifyVerbatimQuote(sourceBody, proposal.evidence_quote);
    if (!quoteCheck.ok) {
      blocked.push({
        proposal,
        event_type: "quote_gate_blocked",
        reason: quoteCheck.reason,
      });
      continue;
    }

    const existing = byKey.get(normalizedKey);
    const lockCheck = checkVerifiedLock({
      existingCurrentFact: existing,
      sourceOrigin,
      proposedStatus: proposal.status,
      allowVerifiedOverride,
    });

    if (lockCheck.blocked && existing) {
      conflicts.push({
        proposal,
        quote_start: quoteCheck.start,
        quote_end: quoteCheck.end,
        conflict: {
          existing_fact_id: existing.id,
          existing_revision: existing.revision,
          existing_value: existing.value_text,
          existing_status: existing.status,
          reason: lockCheck.reason,
        },
      });
      blocked.push({
        proposal,
        event_type: "verified_lock_blocked",
        reason: lockCheck.reason,
      });
      continue;
    }

    // Downgrade non-clinical origins to never auto-verify
    const safeStatus: FactStatus =
      proposal.status === "verified" && !isClinicalOrigin(sourceOrigin)
        ? "active"
        : proposal.status;

    accepted.push({
      proposal: { ...proposal, status: safeStatus },
      quote_start: quoteCheck.start,
      quote_end: quoteCheck.end,
    });
  }

  return { accepted, conflicts, blocked };
}

/**
 * Build a snapshot array of current facts used to generate a Shift Handoff Card.
 */
export function buildBasedOnSnapshots(facts: CareFact[]): BasedOnSnapshot[] {
  return facts
    .filter((f) => f.is_current)
    .sort((a, b) => a.fact_key.localeCompare(b.fact_key))
    .map((f) => ({
      fact_id: f.id,
      fact_key: f.fact_key,
      revision: f.revision,
      title: f.title,
      value_text: f.value_text,
      status: f.status,
      category: f.category,
    }));
}

/**
 * Compute exact provenance diffs between what the Handoff Card was built from
 * (`based_on_fact_ids`) and the live current facts in the ledger.
 */
export function computeStaleDiffs(
  handoff: HandoffCard,
  allFacts: CareFact[]
): StaleDiffItem[] {
  const currentFacts = allFacts.filter((f) => f.is_current);
  const snapshotByKey = new Map<string, BasedOnSnapshot>();
  for (const snap of handoff.based_on_fact_ids ?? []) {
    snapshotByKey.set(snap.fact_key, snap);
  }

  const diffs: StaleDiffItem[] = [];
  for (const fact of currentFacts) {
    const prev = snapshotByKey.get(fact.fact_key);
    if (!prev) {
      diffs.push({
        kind: fact.status === "refuted" ? "refuted" : "added",
        fact_key: fact.fact_key,
        title: fact.title,
        category: fact.category,
        current_revision: fact.revision,
        current_value: fact.value_text,
        current_status: fact.status,
        evidence_quote: fact.evidence_quote,
        source_id: fact.source_id,
      });
      continue;
    }

    if (
      prev.fact_id !== fact.id ||
      prev.revision !== fact.revision ||
      prev.value_text !== fact.value_text ||
      prev.status !== fact.status
    ) {
      let kind: StaleDiffItem["kind"] = "updated";
      if (fact.status === "refuted" && prev.status !== "refuted") {
        kind = "refuted";
      } else if (prev.value_text === fact.value_text && prev.status !== fact.status) {
        kind = "status_changed";
      }

      diffs.push({
        kind,
        fact_key: fact.fact_key,
        title: fact.title,
        category: fact.category,
        previous_revision: prev.revision,
        previous_value: prev.value_text,
        previous_status: prev.status,
        current_revision: fact.revision,
        current_value: fact.value_text,
        current_status: fact.status,
        evidence_quote: fact.evidence_quote,
        source_id: fact.source_id,
      });
    }
  }

  return diffs;
}

/**
 * Split a source body into [before, highlightedQuote, after] using exact substring coordinates.
 */
export function splitSourceWithHighlight(
  source: CareSource,
  quote: string,
  start?: number,
  end?: number
): { before: string; match: string; after: string; matched: boolean } {
  const body = source.body;
  if (
    typeof start === "number" &&
    typeof end === "number" &&
    start >= 0 &&
    end <= body.length &&
    body.slice(start, end) === quote
  ) {
    return {
      before: body.slice(0, start),
      match: body.slice(start, end),
      after: body.slice(end),
      matched: true,
    };
  }
  const idx = body.indexOf(quote);
  if (idx === -1) {
    return { before: body, match: "", after: "", matched: false };
  }
  return {
    before: body.slice(0, idx),
    match: body.slice(idx, idx + quote.length),
    after: body.slice(idx + quote.length),
    matched: true,
  };
}
