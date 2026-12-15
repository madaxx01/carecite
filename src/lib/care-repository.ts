"use client";

import { getAmplifyBackend } from "./amplify-client";
import { buildBasedOnSnapshots } from "./citemem";
import { createEleanorDemoBundle } from "./demo-data";
import { HIPAA_WAIVER_VERSION, validateWaiverConsent } from "./legal";
import type {
  BasedOnSnapshot,
  CareCircle,
  CareCircleBundle,
  CareFact,
  CareSource,
  FactStatus,
  GuardrailEvent,
  GuardrailEventType,
  HandoffCard,
  ProposedFactChange,
  SourceOrigin,
  WaiverConsent,
  WaiverConsentInput,
} from "./types";

export async function listUserCircles(): Promise<{
  circles: CareCircle[];
  error: string | null;
}> {
  const backend = getAmplifyBackend();
  const { data, error } = await backend
    .from("care_circles")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    return { circles: [], error: error.message || String(error.code) };
  }
  return { circles: (data ?? []) as CareCircle[], error: null };
}

export async function loadCircleBundle(circleId: string): Promise<{
  bundle: CareCircleBundle | null;
  error: string | null;
}> {
  const backend = getAmplifyBackend();
  const [circleRes, sourcesRes, factsRes, handoffRes, guardrailsRes, waiverRes] =
    await Promise.all([
      backend.from("care_circles").select("*").eq("id", circleId).single(),
      backend
        .from("care_sources")
        .select("*")
        .eq("circle_id", circleId)
        .order("observed_at", { ascending: false }),
      backend
        .from("care_facts")
        .select("*")
        .eq("circle_id", circleId)
        .order("created_at", { ascending: false }),
      backend
        .from("handoff_cards")
        .select("*")
        .eq("circle_id", circleId)
        .maybeSingle(),
      backend
        .from("guardrail_events")
        .select("*")
        .eq("circle_id", circleId)
        .order("created_at", { ascending: false })
        .limit(30),
      backend
        .from("waiver_consents")
        .select("*")
        .eq("circle_id", circleId)
        .order("accepted_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  if (circleRes.error || !circleRes.data) {
    return {
      bundle: null,
      error: circleRes.error?.message || "Care circle not found.",
    };
  }

  const facts = (factsRes.data ?? []) as CareFact[];
  let handoff = handoffRes.data as HandoffCard | null;

  if (!handoff) {
    handoff = {
      id: "pending",
      circle_id: circleId,
      summary_text:
        "No shift handoff card generated yet. Log your first doctor note or caregiver update, then click Refresh Handoff Card.",
      critical_alerts: [],
      based_on_fact_ids: [],
      is_stale: facts.length > 0,
      stale_reason: facts.length > 0 ? "Handoff card has not been generated yet" : null,
      model_id: "us.amazon.nova-2-lite-v1:0",
      generated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  } else {
    // Guard JSONB normalization
    handoff = {
      ...handoff,
      critical_alerts: Array.isArray(handoff.critical_alerts)
        ? handoff.critical_alerts
        : [],
      based_on_fact_ids: Array.isArray(handoff.based_on_fact_ids)
        ? (handoff.based_on_fact_ids as BasedOnSnapshot[])
        : [],
    };
  }

  return {
    bundle: {
      circle: circleRes.data as CareCircle,
      sources: (sourcesRes.data ?? []) as CareSource[],
      facts,
      handoff,
      guardrails: (guardrailsRes.data ?? []) as GuardrailEvent[],
      waiverConsent: waiverRes.error ? null : ((waiverRes.data as WaiverConsent | null) ?? null),
    },
    error: null,
  };
}

export async function recordWaiverConsent(
  input: WaiverConsentInput
): Promise<{ consent: WaiverConsent | null; error: string | null }> {
  const version = (input.waiver_version ?? HIPAA_WAIVER_VERSION).trim();
  const check = validateWaiverConsent({ ...input, waiver_version: version });
  if (!check.ok) {
    return { consent: null, error: check.reason };
  }

  const backend = getAmplifyBackend();
  const { data, error } = await backend
    .from("waiver_consents")
    .insert({
      circle_id: input.circle_id ?? null,
      scope: input.scope,
      waiver_version: version,
      hipaa_non_covered_acknowledged: input.hipaa_non_covered_acknowledged,
      caregiver_authority_attested: input.caregiver_authority_attested,
      medical_disclaimer_acknowledged: input.medical_disclaimer_acknowledged,
    })
    .select()
    .single();

  if (error || !data) {
    return {
      consent: null,
      error: error?.message || "Could not record HIPAA waiver acceptance.",
    };
  }
  return { consent: data as WaiverConsent, error: null };
}

export async function getLatestAccountWaiverConsent(): Promise<{
  consent: WaiverConsent | null;
  error: string | null;
}> {
  const backend = getAmplifyBackend();
  const { data, error } = await backend
    .from("waiver_consents")
    .select("*")
    .order("accepted_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return { consent: null, error: error.message || String(error.code) };
  }
  return { consent: (data as WaiverConsent | null) ?? null, error: null };
}

export async function createPrivateCircle(input: {
  patient_name: string;
  patient_dob?: string;
  primary_physician?: string;
  pharmacy_info?: string;
  emergency_contact?: string;
  care_summary?: string;
  hipaa_non_covered_acknowledged: boolean;
  caregiver_authority_attested: boolean;
  medical_disclaimer_acknowledged: boolean;
  waiver_version?: string;
}): Promise<{ circle: CareCircle | null; error: string | null }> {
  const precheck = validateWaiverConsent({
    scope: "care_circle_create",
    circle_id: "pending",
    waiver_version: input.waiver_version ?? HIPAA_WAIVER_VERSION,
    hipaa_non_covered_acknowledged: input.hipaa_non_covered_acknowledged,
    caregiver_authority_attested: input.caregiver_authority_attested,
    medical_disclaimer_acknowledged: input.medical_disclaimer_acknowledged,
  });
  if (!precheck.ok) {
    return { circle: null, error: precheck.reason };
  }

  const backend = getAmplifyBackend();
  const { data, error } = await backend
    .from("care_circles")
    .insert({
      patient_name: input.patient_name.trim(),
      patient_dob: input.patient_dob?.trim() || "",
      primary_physician: input.primary_physician?.trim() || "",
      pharmacy_info: input.pharmacy_info?.trim() || "",
      emergency_contact: input.emergency_contact?.trim() || "",
      care_summary: input.care_summary?.trim() || "",
    })
    .select()
    .single();

  if (error || !data) {
    return {
      circle: null,
      error: error?.message || "Could not create care circle.",
    };
  }

  const circle = data as CareCircle;
  const { error: consentErr } = await recordWaiverConsent({
    scope: "care_circle_create",
    circle_id: circle.id,
    waiver_version: input.waiver_version ?? HIPAA_WAIVER_VERSION,
    hipaa_non_covered_acknowledged: input.hipaa_non_covered_acknowledged,
    caregiver_authority_attested: input.caregiver_authority_attested,
    medical_disclaimer_acknowledged: input.medical_disclaimer_acknowledged,
  });

  if (consentErr) {
    await backend.from("care_circles").delete().eq("id", circle.id);
    return {
      circle: null,
      error: `Could not log required HIPAA waiver acknowledgment: ${consentErr}`,
    };
  }

  await backend.from("handoff_cards").insert({
    circle_id: circle.id,
    summary_text: `• ${circle.patient_name}'s care ledger is ready. Log a doctor visit note, pharmacy label, or caregiver text to build a quote-backed Shift Handoff Card.`,
    critical_alerts: [],
    based_on_fact_ids: [],
    is_stale: false,
    stale_reason: null,
  });

  return { circle, error: null };
}

/**
 * Seeds Eleanor's full sample care circle directly into the signed-in user's
 * RLS-protected Amplify Gen 3 Postgres tables (passing the real Postgres verbatim-quote trigger!).
 */
export async function seedSampleCircleForUser(): Promise<{
  circle: CareCircle | null;
  error: string | null;
}> {
  const demo = createEleanorDemoBundle();
  const backend = getAmplifyBackend();

  const { data: circleData, error: circleErr } = await backend
    .from("care_circles")
    .insert({
      patient_name: demo.circle.patient_name,
      patient_dob: demo.circle.patient_dob,
      primary_physician: demo.circle.primary_physician,
      pharmacy_info: demo.circle.pharmacy_info,
      emergency_contact: demo.circle.emergency_contact,
      care_summary: demo.circle.care_summary,
    })
    .select()
    .single();

  if (circleErr || !circleData) {
    return {
      circle: null,
      error: circleErr?.message || "Failed to create sample care circle.",
    };
  }

  const circle = circleData as CareCircle;
  const sourceIdMap = new Map<string, string>();

  for (const src of demo.sources) {
    const { data: sData, error: sErr } = await backend
      .from("care_sources")
      .insert({
        circle_id: circle.id,
        origin: src.origin,
        author_name: src.author_name,
        title: src.title,
        body: src.body,
        observed_at: src.observed_at,
      })
      .select()
      .single();

    if (sErr || !sData) {
      return {
        circle: null,
        error: sErr?.message || "Failed to seed care source.",
      };
    }
    sourceIdMap.set(src.id, (sData as CareSource).id);
  }

  const insertedFacts: CareFact[] = [];
  for (const fact of demo.facts) {
    const mappedSourceId = sourceIdMap.get(fact.source_id);
    if (!mappedSourceId) continue;

    const { data: fData, error: fErr } = await backend
      .from("care_facts")
      .insert({
        circle_id: circle.id,
        source_id: mappedSourceId,
        fact_key: fact.fact_key,
        category: fact.category,
        revision: fact.revision,
        title: fact.title,
        value_text: fact.value_text,
        status: fact.status,
        evidence_quote: fact.evidence_quote,
        supersedes_id: null,
        is_current: true,
        verified_by: fact.verified_by,
        verified_at: fact.verified_at,
      })
      .select()
      .single();

    if (fErr || !fData) {
      return {
        circle: null,
        error: fErr?.message || "Failed to seed quote-backed fact.",
      };
    }
    insertedFacts.push(fData as CareFact);
  }

  const { error: hErr } = await backend.from("handoff_cards").insert({
    circle_id: circle.id,
    summary_text: demo.handoff.summary_text,
    critical_alerts: demo.handoff.critical_alerts,
    based_on_fact_ids: buildBasedOnSnapshots(insertedFacts),
    is_stale: false,
    stale_reason: null,
    model_id: demo.handoff.model_id,
  });

  if (hErr) {
    return { circle: null, error: hErr.message || "Failed to seed handoff card." };
  }

  return { circle, error: null };
}

export async function insertSourceToPostgres(input: {
  circle_id: string;
  origin: SourceOrigin;
  author_name: string;
  title: string;
  body: string;
}): Promise<{ source: CareSource | null; error: string | null }> {
  const backend = getAmplifyBackend();
  const { data, error } = await backend
    .from("care_sources")
    .insert({
      circle_id: input.circle_id,
      origin: input.origin,
      author_name: input.author_name,
      title: input.title,
      body: input.body,
      observed_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !data) {
    return { source: null, error: error?.message || "Failed to log source." };
  }
  return { source: data as CareSource, error: null };
}

export async function commitFactToPostgres(params: {
  circle_id: string;
  source_id: string;
  proposal: ProposedFactChange;
  existingFact: CareFact | undefined;
  verifiedBy?: string | null;
}): Promise<{ fact: CareFact | null; error: string | null }> {
  const backend = getAmplifyBackend();
  const { circle_id, source_id, proposal, existingFact, verifiedBy } = params;

  const nextRevision = existingFact ? existingFact.revision + 1 : 1;

  if (existingFact) {
    const { error: updErr } = await backend
      .from("care_facts")
      .update({ is_current: false })
      .eq("id", existingFact.id);
    if (updErr) {
      return {
        fact: null,
        error: updErr.message || "Failed to supersede previous revision.",
      };
    }
  }

  const { data, error } = await backend
    .from("care_facts")
    .insert({
      circle_id,
      source_id,
      fact_key: proposal.fact_key,
      category: proposal.category,
      revision: nextRevision,
      title: proposal.title,
      value_text: proposal.value_text,
      status: proposal.status,
      evidence_quote: proposal.evidence_quote,
      supersedes_id: existingFact?.id ?? null,
      is_current: true,
      verified_by: proposal.status === "verified" ? verifiedBy || "Primary Caregiver" : null,
      verified_at: proposal.status === "verified" ? new Date().toISOString() : null,
    })
    .select()
    .single();

  if (error || !data) {
    return {
      fact: null,
      error: error?.message || "Database rejected fact (CiteMem Quote Gate).",
    };
  }

  return { fact: data as CareFact, error: null };
}

export async function updateFactStatusInPostgres(params: {
  fact: CareFact;
  nextStatus: FactStatus;
  verifiedBy: string | null;
}): Promise<{ fact: CareFact | null; error: string | null }> {
  const backend = getAmplifyBackend();
  const { fact, nextStatus, verifiedBy } = params;

  const { error: updErr } = await backend
    .from("care_facts")
    .update({ is_current: false })
    .eq("id", fact.id);
  if (updErr) {
    return { fact: null, error: updErr.message || "Failed to update revision." };
  }

  const { data, error } = await backend
    .from("care_facts")
    .insert({
      circle_id: fact.circle_id,
      source_id: fact.source_id,
      fact_key: fact.fact_key,
      category: fact.category,
      revision: fact.revision + 1,
      title: fact.title,
      value_text: fact.value_text,
      status: nextStatus,
      evidence_quote: fact.evidence_quote,
      supersedes_id: fact.id,
      is_current: true,
      verified_by: nextStatus === "verified" ? verifiedBy || "Primary Caregiver" : null,
      verified_at: nextStatus === "verified" ? new Date().toISOString() : null,
    })
    .select()
    .single();

  if (error || !data) {
    return { fact: null, error: error?.message || "Failed to write revision." };
  }
  return { fact: data as CareFact, error: null };
}

export async function logGuardrailEventToPostgres(input: {
  circle_id: string;
  event_type: GuardrailEventType;
  proposed_fact_key: string;
  proposed_claim: string;
  proposed_quote: string;
  reason: string;
  source_id: string | null;
}): Promise<void> {
  const backend = getAmplifyBackend();
  await backend.from("guardrail_events").insert({
    circle_id: input.circle_id,
    event_type: input.event_type,
    proposed_fact_key: input.proposed_fact_key,
    proposed_claim: input.proposed_claim,
    proposed_quote: input.proposed_quote,
    reason: input.reason,
    source_id: input.source_id,
  });
}

export async function saveRefreshedHandoffToPostgres(params: {
  circle_id: string;
  summary_text: string;
  critical_alerts: string[];
  based_on_fact_ids: BasedOnSnapshot[];
  model_id: string;
}): Promise<{ handoff: HandoffCard | null; error: string | null }> {
  const backend = getAmplifyBackend();
  const now = new Date().toISOString();

  const { data, error } = await backend
    .from("handoff_cards")
    .upsert(
      {
        circle_id: params.circle_id,
        summary_text: params.summary_text,
        critical_alerts: params.critical_alerts,
        based_on_fact_ids: params.based_on_fact_ids,
        is_stale: false,
        stale_reason: null,
        model_id: params.model_id,
        generated_at: now,
        updated_at: now,
      },
      { onConflict: "circle_id" }
    )
    .select()
    .single();

  if (error || !data) {
    return {
      handoff: null,
      error: error?.message || "Failed to save handoff card.",
    };
  }
  return { handoff: data as HandoffCard, error: null };
}
