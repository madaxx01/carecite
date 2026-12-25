"use client";

import { useState } from "react";
import { ArrowLeft, CheckCircle2, Lock, ShieldAlert, Sparkles } from "lucide-react";
import { Modal } from "./AuthModal";
import { DEMO_SCENARIOS, type DemoScenarioPreset } from "@/lib/demo-data";
import { evaluateProposals } from "@/lib/citemem";
import { SOURCE_PRIVACY_REMINDER } from "@/lib/legal";
import type {
  BlockedProposalResult,
  CareFact,
  ExtractionApiResponse,
  ProposedFactChange,
  SourceOrigin,
  VerifiedProposalResult,
} from "@/lib/types";

interface SourceComposerProps {
  existingFacts: CareFact[];
  onClose: () => void;
  initialScenario?: DemoScenarioPreset;
  demo: boolean;
  circleId?: string | null;
  defaultAuthorName?: string;
  canOverrideVerified?: boolean;
  onCommitSourceAndFacts: (payload: {
    origin: SourceOrigin;
    author_name: string;
    title: string;
    body: string;
    accepted: VerifiedProposalResult[];
    blocked: BlockedProposalResult[];
    repairAttempts: number;
  }) => Promise<void>;
  onRecordTourStep?: (step: "quote_gate" | "stale_card") => void;
  onOpenHipaaNotice?: () => void;
}

const ORIGIN_OPTIONS: { value: SourceOrigin; label: string }[] = [
  { value: "portal_summary", label: "Doctor / Patient Portal" },
  { value: "doctor_note", label: "After-Visit Summary" },
  { value: "pharmacy", label: "Pharmacy Label / Call" },
  { value: "caregiver_text", label: "Family Group Text" },
  { value: "discharge", label: "Hospital Discharge" },
];

export function SourceComposer({
  existingFacts,
  initialScenario,
  demo,
  circleId,
  defaultAuthorName,
  canOverrideVerified = true,
  onClose,
  onCommitSourceAndFacts,
  onRecordTourStep,
  onOpenHipaaNotice,
}: SourceComposerProps) {
  const [origin, setOrigin] = useState<SourceOrigin>(initialScenario?.origin ?? "portal_summary");
  const [authorName, setAuthorName] = useState(
    initialScenario?.author_name ?? defaultAuthorName ?? ""
  );
  const [title, setTitle] = useState(initialScenario?.title ?? "");
  const [body, setBody] = useState(initialScenario?.body ?? "");
  const [extracting, setExtracting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    result: ExtractionApiResponse;
    overriddenKeys: Set<string>;
  } | null>(null);

  function loadScenario(preset: DemoScenarioPreset) {
    setOrigin(preset.origin);
    setAuthorName(preset.author_name);
    setTitle(preset.title);
    setBody(preset.body);
    setError(null);
    setPreview(null);

    if (preset.mode === "hallucination_test") {
      // Directly exercise CiteMem's fail-closed Quote Gate with a simulated AI hallucination
      const hallucinatedProposals: ProposedFactChange[] = [
        {
          fact_key: "med:eliquis",
          category: "medication",
          title: "Eliquis (Apixaban)",
          value_text: "Discontinue all blood thinners immediately",
          status: "refuted",
          evidence_quote: "Doctor said to stop all blood thinners right away.",
          rationale: "Simulated ungrounded AI hallucination not present in source text",
        },
        {
          fact_key: "routine:pillbox-status",
          category: "routine",
          title: "Weekly Pillbox Refill",
          value_text: "Pillbox refilled through Sunday evening",
          status: "active",
          evidence_quote: "Pillbox is refilled through Sunday evening.",
          rationale: "Exact verbatim quote present in source text",
        },
      ];

      const evalRes = evaluateProposals({
        sourceBody: preset.body,
        sourceOrigin: preset.origin,
        existingCurrentFacts: existingFacts,
        proposals: hallucinatedProposals,
      });

      setPreview({
        result: {
          model_id: "citemem-quote-gate-simulator",
          repair_attempts: 0,
          accepted: evalRes.accepted,
          blocked: evalRes.blocked,
          conflicts: evalRes.conflicts,
          note: "This simulation checks two claims against the same message. Only the pillbox quote appears in the original text.",
        },
        overriddenKeys: new Set(),
      });
      onRecordTourStep?.("quote_gate");
    }
  }

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim().length < 5) {
      setError("Please paste or type a care message (at least 5 characters).");
      return;
    }

    setExtracting(true);
    setError(null);
    setPreview(null);

    try {
      const res = await fetch("/api/ai/extract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          circleId: !demo && circleId ? circleId : undefined,
          sourceBody: body.trim(),
          sourceOrigin: origin,
          authorName: authorName.trim() || "Family Caregiver",
          existingFacts: existingFacts.filter((f) => f.is_current),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Extraction failed.");
        return;
      }
      if (data.blocked?.length || data.conflicts?.length) onRecordTourStep?.("quote_gate");
      setPreview({
        result: data as ExtractionApiResponse,
        overriddenKeys: new Set(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reach Bedrock extractor."
      );
    } finally {
      setExtracting(false);
    }
  }

  function toggleOverrideConflict(factKey: string) {
    if (!preview) return;
    const next = new Set(preview.overriddenKeys);
    if (next.has(factKey)) {
      next.delete(factKey);
    } else {
      next.add(factKey);
    }
    setPreview({ ...preview, overriddenKeys: next });
  }

  async function handleCommit() {
    if (!preview) return;
    setCommitting(true);
    setError(null);

    try {
      const promotedConflicts = preview.result.conflicts.filter((c) =>
        preview.overriddenKeys.has(c.proposal.fact_key)
      );
      const remainingBlocked = preview.result.blocked.filter(
        (b) =>
          !(
            b.event_type === "verified_lock_blocked" &&
            preview.overriddenKeys.has(b.proposal.fact_key)
          )
      );

      const finalAccepted = [...preview.result.accepted, ...promotedConflicts].map((item) =>
        !canOverrideVerified && item.proposal.status === "verified"
          ? { ...item, proposal: { ...item.proposal, status: "active" as const } }
          : item
      );

      await onCommitSourceAndFacts({
        origin,
        author_name: authorName.trim() || "Family Caregiver",
        title:
          title.trim() ||
          `${ORIGIN_OPTIONS.find((o) => o.value === origin)?.label ?? "Care Update"}`,
        body: body.trim(),
        accepted: finalAccepted,
        blocked: remainingBlocked,
        repairAttempts: preview.result.repair_attempts,
      });

      if (finalAccepted.length > 0) {
        onRecordTourStep?.("stale_card");
      }
      if (remainingBlocked.length > 0) {
        onRecordTourStep?.("quote_gate");
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save care update.");
    } finally {
      setCommitting(false);
    }
  }

  const result = preview?.result;
  const blocked = result?.blocked.filter((item) => item.event_type === "quote_gate_blocked") ?? [];
  const busy = extracting || committing;

  return (
    <Modal
      key={preview ? "review" : "edit"}
      title={preview ? "Review care updates" : "Add source"}
      onClose={onClose}
      busy={busy}
      className="wide"
    >
      {preview && result ? (
        <div className="form">
          <p className="caption">{result.model_id} · {result.repair_attempts} repair attempts</p>
          {result.note && <p className="notice">{result.note}</p>}
          {blocked.map(({ proposal, reason }, index) => (
            <section className="notice error" key={index}>
              <h3><ShieldAlert size={17} /> Blocked · Quote missing from source</h3>
              <strong>{proposal.title} — {proposal.value_text}</strong>
              <p>Unmatched quote “{proposal.evidence_quote}”</p>
              <p>{reason}</p>
            </section>
          ))}
          {result.conflicts.map(({ proposal, conflict }, index) => {
            const override = preview.overriddenKeys.has(proposal.fact_key);
            return (
              <section className="notice warning" key={index}>
                <h3><Lock size={16} /> Verified lock · {proposal.title}</h3>
                <p>{conflict?.reason}</p>
                <p><strong>Verified</strong> · {conflict?.existing_value}</p>
                <p><strong>Proposed</strong> · {proposal.value_text}</p>
                <p>“{proposal.evidence_quote}”</p>
                {canOverrideVerified ? (
                  <>
                    <button className="btn" disabled={busy} aria-pressed={override} onClick={() => toggleOverrideConflict(proposal.fact_key)}>
                      {override ? "Undo override" : "Override verified lock"}
                    </button>
                    <p>{override ? "Saving will add the proposed revision." : "The verified record will stay unchanged."}</p>
                  </>
                ) : (
                  <p>The verified record will stay unchanged. Only the circle owner or a primary caregiver can override a verified lock.</p>
                )}
              </section>
            );
          })}
          {result.accepted.length > 0 && (
            <section className="review-list">
              <h3><CheckCircle2 size={17} /> Matched source quotes ({result.accepted.length})</h3>
              {result.accepted.map(({ proposal, quote_start, quote_end }, index) => (
                <article key={index}>
                  <strong>{proposal.title}</strong> · {proposal.status}
                  <p>{proposal.value_text}</p>
                  <blockquote>“{proposal.evidence_quote}”</blockquote>
                  <p className="caption">{proposal.fact_key} · Characters {quote_start}–{quote_end}</p>
                </article>
              ))}
            </section>
          )}
          {!result.accepted.length && !result.blocked.length && !result.conflicts.length && (
            <p>No new facts found. You can still save this message to Sources.</p>
          )}
          {error && <p className="notice error" role="alert">{error}</p>}
          <div className="flex justify-between gap-2 flex-wrap">
            <button className="btn" disabled={busy} onClick={() => { setPreview(null); setError(null); }}>
              <ArrowLeft size={16} /> Edit source
            </button>
            <button className="btn primary" disabled={busy} onClick={handleCommit}>
              {committing ? "Saving…" : "Save to ledger"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="intro">Check a note or message for care updates. You’ll review the exact quotes before saving.</p>
          <details className="presets" open={demo}>
              <summary>Try a demo scenario</summary>
              {!demo && <p>These examples use Eleanor’s sample data. Saving adds it to the current private circle.</p>}
              <div className="flex flex-wrap gap-2">
                {DEMO_SCENARIOS.map((preset, index) => (
                  <button
                    type="button" className="filter" key={preset.id} disabled={busy}
                    title={preset.description} aria-pressed={body === preset.body}
                    onClick={() => loadScenario(preset)}
                  >
                    {["Dosage change", "Verified lock", "Quote check"][index]}
                  </button>
                ))}
              </div>
          </details>
          <form onSubmit={handleExtract}>
            <fieldset className="form" disabled={busy}>
              <div className="fields">
                <label>
                  Source type
                  <select value={origin} onChange={(e) => setOrigin(e.target.value as SourceOrigin)}>
                    {ORIGIN_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </label>
                <label>
                  Author
                  <input value={authorName} onChange={(e) => setAuthorName(e.target.value)} placeholder="Doctor, caregiver or pharmacy" />
                </label>
              </div>
              <label>
                Title (optional)
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What’s this update about?" />
              </label>
              <label>
                Original message
                <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Paste the full text here…" />
              </label>
              <p className="privacy-reminder">
                <ShieldAlert size={15} />
                <span>
                  {SOURCE_PRIVACY_REMINDER}{" "}
                  {onOpenHipaaNotice && (
                    <button
                      type="button"
                      className="inline-link"
                      onClick={onOpenHipaaNotice}
                    >
                      Read HIPAA Notice
                    </button>
                  )}
                </span>
              </p>
              {error && <p className="notice error" role="alert">{error}</p>}
              <button type="submit" className="btn primary" disabled={busy || body.trim().length < 5}>
                <Sparkles size={17} /> {extracting ? "Checking quotes…" : "Extract with Amazon Bedrock"}
              </button>
            </fieldset>
          </form>
        </>
      )}
    </Modal>
  );
}
