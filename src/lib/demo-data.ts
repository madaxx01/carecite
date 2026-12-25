import { buildBasedOnSnapshots, verifyVerbatimQuote } from "./citemem";
import type { CareCircleBundle, CareFact, CareSource, GuardrailEvent, SourceOrigin } from "./types";

const DEMO_CIRCLE_ID = "00000000-0000-4000-8000-000000000001";

export interface DemoScenarioPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  origin: SourceOrigin;
  author_name: string;
  title: string;
  body: string;
  mode: "bedrock" | "hallucination_test";
}

export const DEMO_SCENARIOS: DemoScenarioPreset[] = [
  {
    id: "dosage-change",
    label: "Dr. Patel lowers Lisinopril (10mg → 5mg)",
    badge: "Triggers STALE ER Card",
    description:
      "Log a real clinician portal message reducing Lisinopril to 5mg. Watch Amazon Bedrock extract the exact quote, append rev 2, and atomically flip the ER Handoff Card to STALE.",
    origin: "portal_summary",
    author_name: "Dr. Maya Patel, MD",
    title: "Patient Portal — BP Med Adjustment",
    body: "Thanks for logging Eleanor's morning lightheadedness. Starting tomorrow morning, reduce Lisinopril from 10mg to 5mg once daily and recheck standing blood pressure for 5 days. Keep Eliquis 5mg twice daily unchanged.",
    mode: "bedrock",
  },
  {
    id: "sibling-guess",
    label: "Marcus guesses Mom stopped Eliquis",
    badge: "Tests Verified Lock",
    description:
      "Log an uncertain sibling text questioning a doctor-verified blood thinner. CareCite's Verified Lock blocks the casual text from silently overwriting Dr. Patel's verified order.",
    origin: "caregiver_text",
    author_name: "Marcus Vance (Son)",
    title: "Family Group Chat — Evening Check-In",
    body: "Hey everyone, I think Mom stopped taking Eliquis yesterday because she was worried about bruising? Also maybe she had a rash from sulfa antibiotics years ago, not totally sure — we should ask Dr. Patel.",
    mode: "bedrock",
  },
  {
    id: "hallucination-gate",
    label: "Simulate AI Hallucination (Paraphrase)",
    badge: "Tests Quote Gate",
    description:
      "Inject a dangerous unquoted claim ('Discontinue all blood thinners immediately') that does not exist in the source text. Watch CiteMem's fail-closed Quote Gate hard-block it.",
    origin: "caregiver_text",
    author_name: "Sarah Vance (Daughter)",
    title: "Morning Tea & Pillbox Check",
    body: "Mom ate all her oatmeal this morning and felt steady walking to the porch. Pillbox is refilled through Sunday evening.",
    mode: "hallucination_test",
  },
];

function makeSeedFact(
  sources: CareSource[],
  spec: Omit<CareFact, "quote_start" | "quote_end">
): CareFact {
  const src = sources.find((s) => s.id === spec.source_id);
  if (!src) {
    throw new Error(`Seed fact ${spec.id} references missing source ${spec.source_id}`);
  }
  const check = verifyVerbatimQuote(src.body, spec.evidence_quote);
  if (!check.ok) {
    throw new Error(`Seed fact ${spec.id} failed verbatim quote check: ${check.reason}`);
  }
  return {
    ...spec,
    quote_start: check.start,
    quote_end: check.end,
  };
}

export function createEleanorDemoBundle(): CareCircleBundle {
  const sources: CareSource[] = [
    {
      id: "10000000-0000-4000-8000-000000000001",
      circle_id: DEMO_CIRCLE_ID,
      origin: "doctor_note",
      author_name: "Dr. Maya Patel, MD",
      title: "Cardiology Follow-Up — After-Visit Summary",
      body: "Assessment: Controlled paroxysmal atrial fibrillation and hypertension. Continue Lisinopril 10mg once daily each morning. Continue Eliquis (Apixaban) 5mg twice daily with breakfast and dinner — do not skip doses. Severe Penicillin allergy (hives and facial swelling in 2018; strictly avoid amoxicillin and ampicillin). Avoid all NSAIDs including ibuprofen and naproxen due to bleeding risk while on Eliquis.",
      observed_at: "2026-12-02T15:30:00Z",
      created_at: "2026-12-02T15:35:00Z",
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      circle_id: DEMO_CIRCLE_ID,
      origin: "pharmacy",
      author_name: "Oakridge Pharmacy (#4412)",
      title: "Prescription Refill Label — Metoprolol ER",
      body: "Rx #884120: Metoprolol Succinate ER 25mg tablet — take 1 tablet by mouth once daily with morning meal. Hold and call prescriber if resting pulse is under 55 bpm or patient feels dizzy.",
      observed_at: "2026-12-03T18:10:00Z",
      created_at: "2026-12-03T18:12:00Z",
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      circle_id: DEMO_CIRCLE_ID,
      origin: "caregiver_text",
      author_name: "Sarah Vance (Daughter)",
      title: "Family Text — Morning Routine",
      body: "Mom had a great PT session today! Quick handoff note for whoever takes weekend mornings: Mom takes her morning pills at 8:00 AM with warm oatmeal, and the spare weekly pill organizer is in the top left kitchen drawer.",
      observed_at: "2026-12-08T14:20:00Z",
      created_at: "2026-12-08T14:22:00Z",
    },
    {
      id: "10000000-0000-4000-8000-000000000004",
      circle_id: DEMO_CIRCLE_ID,
      origin: "caregiver_text",
      author_name: "Marcus Vance (Son)",
      title: "Family Text — Mild Morning Dizziness",
      body: "Stopped by with groceries at 9:30 AM. Mom mentioned feeling slightly lightheaded standing up after breakfast (BP cuff read 104/62). She felt fine after sitting down and drinking water, messaging Dr. Patel to check.",
      observed_at: "2026-12-10T14:45:00Z",
      created_at: "2026-12-10T14:47:00Z",
    },
  ];

  const facts: CareFact[] = [
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000001",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[0].id,
      fact_key: "med:lisinopril",
      category: "medication",
      revision: 1,
      title: "Lisinopril",
      value_text: "10mg once daily each morning",
      status: "verified",
      evidence_quote: "Continue Lisinopril 10mg once daily each morning.",
      supersedes_id: null,
      is_current: true,
      verified_by: "Sarah Vance (Primary Caregiver)",
      verified_at: "2026-12-02T16:00:00Z",
      created_at: "2026-12-02T15:36:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000002",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[0].id,
      fact_key: "med:eliquis",
      category: "medication",
      revision: 1,
      title: "Eliquis (Apixaban)",
      value_text: "5mg twice daily with breakfast & dinner — do not skip doses",
      status: "verified",
      evidence_quote:
        "Continue Eliquis (Apixaban) 5mg twice daily with breakfast and dinner — do not skip doses.",
      supersedes_id: null,
      is_current: true,
      verified_by: "Sarah Vance (Primary Caregiver)",
      verified_at: "2026-12-02T16:00:00Z",
      created_at: "2026-12-02T15:36:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000003",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[0].id,
      fact_key: "allergy:penicillin",
      category: "allergy",
      revision: 1,
      title: "Penicillin Allergy (Severe)",
      value_text: "Severe hives & facial swelling (2018) — strictly avoid amoxicillin & ampicillin",
      status: "verified",
      evidence_quote:
        "Severe Penicillin allergy (hives and facial swelling in 2018; strictly avoid amoxicillin and ampicillin).",
      supersedes_id: null,
      is_current: true,
      verified_by: "Sarah Vance (Primary Caregiver)",
      verified_at: "2026-12-02T16:01:00Z",
      created_at: "2026-12-02T15:36:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000004",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[0].id,
      fact_key: "order:avoid-nsaids",
      category: "doctor_order",
      revision: 1,
      title: "Avoid NSAIDs (Ibuprofen / Naproxen)",
      value_text: "No ibuprofen or naproxen due to bleeding risk on Eliquis",
      status: "verified",
      evidence_quote:
        "Avoid all NSAIDs including ibuprofen and naproxen due to bleeding risk while on Eliquis.",
      supersedes_id: null,
      is_current: true,
      verified_by: "Sarah Vance (Primary Caregiver)",
      verified_at: "2026-12-02T16:01:00Z",
      created_at: "2026-12-02T15:36:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000005",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[1].id,
      fact_key: "med:metoprolol-er",
      category: "medication",
      revision: 1,
      title: "Metoprolol Succinate ER",
      value_text: "25mg once daily with morning meal; hold & call if pulse < 55 bpm",
      status: "verified",
      evidence_quote:
        "Metoprolol Succinate ER 25mg tablet — take 1 tablet by mouth once daily with morning meal. Hold and call prescriber if resting pulse is under 55 bpm or patient feels dizzy.",
      supersedes_id: null,
      is_current: true,
      verified_by: "Sarah Vance (Primary Caregiver)",
      verified_at: "2026-12-03T18:30:00Z",
      created_at: "2026-12-03T18:15:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000006",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[2].id,
      fact_key: "routine:morning-meds",
      category: "routine",
      revision: 1,
      title: "Morning Med Routine & Pillbox",
      value_text: "8:00 AM with warm oatmeal; spare weekly organizer in top left kitchen drawer",
      status: "active",
      evidence_quote:
        "Mom takes her morning pills at 8:00 AM with warm oatmeal, and the spare weekly pill organizer is in the top left kitchen drawer.",
      supersedes_id: null,
      is_current: true,
      verified_by: null,
      verified_at: null,
      created_at: "2026-12-08T14:25:00Z",
    }),
    makeSeedFact(sources, {
      id: "20000000-0000-4000-8000-000000000007",
      circle_id: DEMO_CIRCLE_ID,
      source_id: sources[3].id,
      fact_key: "symptom:morning-lightheadedness",
      category: "symptom",
      revision: 1,
      title: "Morning Lightheadedness (Watch)",
      value_text: "Slightly lightheaded standing up after breakfast (BP 104/62); awaiting Dr. Patel guidance",
      status: "tentative",
      evidence_quote:
        "Mom mentioned feeling slightly lightheaded standing up after breakfast (BP cuff read 104/62).",
      supersedes_id: null,
      is_current: true,
      verified_by: null,
      verified_at: null,
      created_at: "2026-12-10T14:50:00Z",
    }),
  ];

  const handoff = {
    id: "30000000-0000-4000-8000-000000000001",
    circle_id: DEMO_CIRCLE_ID,
    summary_text: [
      "• Active Medications: Lisinopril 10mg once daily each morning [med:lisinopril rev 1]; Eliquis (Apixaban) 5mg twice daily with breakfast & dinner — do not skip [med:eliquis rev 1]; Metoprolol Succinate ER 25mg once daily with morning meal (hold & call if resting pulse < 55 bpm) [med:metoprolol-er rev 1].",
      "• Critical Safety: Severe Penicillin allergy (hives & facial swelling; avoid amoxicillin/ampicillin) [allergy:penicillin rev 1]. Strictly avoid NSAIDs (ibuprofen/naproxen) due to Eliquis bleeding risk [order:avoid-nsaids rev 1].",
      "• Shift Watch & Routine: Takes morning pills at 8:00 AM with warm oatmeal; spare organizer in top left kitchen drawer [routine:morning-meds rev 1]. Watch for standing lightheadedness after breakfast (recent BP 104/62; awaiting Dr. Patel follow-up) [symptom:morning-lightheadedness rev 1].",
    ].join("\n"),
    critical_alerts: [
      "SEVERE PENICILLIN ALLERGY — avoid amoxicillin & ampicillin",
      "ON ELIQUIS (BLOOD THINNER) — strictly no ibuprofen / naproxen (NSAIDs)",
      "HOLD METOPROLOL & CALL MD if resting pulse < 55 bpm or dizzy",
    ],
    based_on_fact_ids: buildBasedOnSnapshots(facts),
    is_stale: false,
    stale_reason: null,
    model_id: "us.amazon.nova-2-lite-v1:0",
    generated_at: "2026-12-10T15:00:00Z",
    updated_at: "2026-12-10T15:00:00Z",
  };

  const guardrails: GuardrailEvent[] = [
    {
      id: "40000000-0000-4000-8000-000000000001",
      circle_id: DEMO_CIRCLE_ID,
      event_type: "quote_gate_blocked",
      proposed_fact_key: "med:lisinopril",
      proposed_claim: "Lisinopril: Increase dosage to 20mg daily",
      proposed_quote: "Doctor suggested doubling the blood pressure pill.",
      reason:
        "Quote does not appear verbatim inside the logged source message. Paraphrases and AI hallucinations are blocked by the CiteMem Quote Gate.",
      source_id: sources[3].id,
      created_at: "2026-12-10T14:52:00Z",
    },
    {
      id: "40000000-0000-4000-8000-000000000002",
      circle_id: DEMO_CIRCLE_ID,
      event_type: "verified_lock_blocked",
      proposed_fact_key: "med:eliquis",
      proposed_claim: "Eliquis (Apixaban): Skip evening dose if fatigued",
      proposed_quote: "Mom takes her morning pills at 8:00 AM with warm oatmeal",
      reason:
        'Verified Lock active on "Eliquis (Apixaban)" (rev 1). Informal caregiver texts or tentative guesses cannot overwrite a verified record without explicit caregiver confirmation.',
      source_id: sources[2].id,
      created_at: "2026-12-08T14:26:00Z",
    },
    {
      id: "40000000-0000-4000-8000-000000000003",
      circle_id: DEMO_CIRCLE_ID,
      event_type: "self_repaired",
      proposed_fact_key: "med:metoprolol-er",
      proposed_claim:
        "Metoprolol Succinate ER: 25mg once daily with morning meal; hold & call if pulse < 55 bpm",
      proposed_quote:
        "Hold and call prescriber if resting pulse is under 55 bpm or patient feels dizzy.",
      reason:
        "Initial LLM extraction paraphrased the pulse hold threshold; CiteMem index-preserving self-repair recovered the exact verbatim substring from the pharmacy label.",
      source_id: sources[1].id,
      created_at: "2026-12-03T18:15:00Z",
    },
  ];

  return {
    circle: {
      id: DEMO_CIRCLE_ID,
      patient_name: "Eleanor Vance",
      patient_dob: "04/12/1947 (Age 79)",
      primary_physician: "Dr. Maya Patel, MD — Cedar Grove Internal Medicine (555-0114)",
      pharmacy_info: "Oakridge Pharmacy — 412 Elm St (555-0148)",
      emergency_contact: "Sarah Vance (Daughter) — 555-0192 • Marcus Vance (Son) — 555-0177",
      care_summary: "Paroxysmal atrial fibrillation & hypertension • Home care coordinated by Sarah & Marcus",
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-10T15:00:00Z",
    },
    sources,
    facts,
    handoff,
    guardrails,
  };
}
