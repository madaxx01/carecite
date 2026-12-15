import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBasedOnSnapshots,
  computeStaleDiffs,
  evaluateProposals,
  normalizeFactKey,
  verifyVerbatimQuote,
} from "../citemem";
import { createEleanorDemoBundle } from "../demo-data";
import { HIPAA_WAIVER_VERSION, validateWaiverConsent } from "../legal";
import { canManageMembers, canVerifyRecords, canWriteToCircle } from "../roles";
import type { CareFact } from "../types";

describe("CareCite CiteMem Provenance Engine", () => {
  it("normalizes category + title into stable fact keys", () => {
    assert.equal(normalizeFactKey("medication", "Lisinopril 5mg"), "med:lisinopril-5mg");
    assert.equal(normalizeFactKey("allergy", "allergy:Penicillin"), "allergy:penicillin");
    assert.equal(normalizeFactKey("doctor_order", "Avoid NSAIDs!"), "order:avoid-nsaids");
  });

  it("enforces fail-closed verbatim substring quotes", () => {
    const body = "Continue Lisinopril 10mg once daily each morning.";
    const ok = verifyVerbatimQuote(body, "Lisinopril 10mg once daily");
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(body.slice(ok.start, ok.end), "Lisinopril 10mg once daily");
    }

    const hallucinated = verifyVerbatimQuote(
      body,
      "Discontinue all blood thinners immediately"
    );
    assert.equal(hallucinated.ok, false);

    const paraphrased = verifyVerbatimQuote(
      body,
      "Take Lisinopril 10 mg every morning"
    );
    assert.equal(paraphrased.ok, false);
  });

  it("blocks casual sibling texts from overwriting caregiver-verified orders", () => {
    const demo = createEleanorDemoBundle();
    const res = evaluateProposals({
      sourceBody:
        "Hey I think Mom stopped taking Eliquis yesterday because of bruising?",
      sourceOrigin: "caregiver_text",
      existingCurrentFacts: demo.facts,
      proposals: [
        {
          fact_key: "med:eliquis",
          category: "medication",
          title: "Eliquis (Apixaban)",
          value_text: "Stopped taking Eliquis yesterday",
          status: "tentative",
          evidence_quote: "Mom stopped taking Eliquis yesterday",
        },
      ],
    });

    assert.equal(res.accepted.length, 0);
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.blocked[0]?.event_type, "verified_lock_blocked");

    // Explicit caregiver override permits appending a new revision
    const overridden = evaluateProposals({
      sourceBody:
        "Hey I think Mom stopped taking Eliquis yesterday because of bruising?",
      sourceOrigin: "caregiver_text",
      existingCurrentFacts: demo.facts,
      allowVerifiedOverride: true,
      proposals: [
        {
          fact_key: "med:eliquis",
          category: "medication",
          title: "Eliquis (Apixaban)",
          value_text: "Held temporarily pending MD call",
          status: "active",
          evidence_quote: "Mom stopped taking Eliquis yesterday",
        },
      ],
    });
    assert.equal(overridden.accepted.length, 1);
    assert.equal(overridden.conflicts.length, 0);
  });

  it("computes exact stale diffs when a medication dosage changes from rev 1 to rev 2", () => {
    const demo = createEleanorDemoBundle();
    const oldLisinopril = demo.facts.find((f) => f.fact_key === "med:lisinopril")!;
    const rev2: CareFact = {
      ...oldLisinopril,
      id: "rev-2-lisinopril",
      revision: 2,
      value_text: "5mg once daily starting tomorrow morning",
      evidence_quote: "reduce Lisinopril from 10mg to 5mg once daily",
      supersedes_id: oldLisinopril.id,
      is_current: true,
    };

    const nextFacts = [
      rev2,
      ...demo.facts.map((f) =>
        f.id === oldLisinopril.id ? { ...f, is_current: false } : f
      ),
    ];

    const diffs = computeStaleDiffs(demo.handoff, nextFacts);
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].kind, "updated");
    assert.equal(diffs[0].previous_revision, 1);
    assert.equal(diffs[0].current_revision, 2);
    assert.equal(diffs[0].previous_value, "10mg once daily each morning");
    assert.equal(diffs[0].current_value, "5mg once daily starting tomorrow morning");

    // Rebuilding snapshot clears stale diff
    const rebuiltHandoff = {
      ...demo.handoff,
      based_on_fact_ids: buildBasedOnSnapshots(nextFacts),
      is_stale: false,
    };
    assert.equal(computeStaleDiffs(rebuiltHandoff, nextFacts).length, 0);
  });

  it("validates every seed fact in Eleanor's Care Circle passes strict quote verification", () => {
    const demo = createEleanorDemoBundle();
    assert.equal(demo.sources.length, 4);
    assert.equal(demo.facts.length, 7);
    for (const fact of demo.facts) {
      const src = demo.sources.find((s) => s.id === fact.source_id);
      assert.ok(src, `Source exists for ${fact.fact_key}`);
      const check = verifyVerbatimQuote(src.body, fact.evidence_quote);
      assert.equal(check.ok, true, `Quote valid for ${fact.fact_key}`);
    }
  });
});

describe("HIPAA Notice & Waiver Consent Invariants", () => {
  it("accepts valid account signup waiver acknowledgment", () => {
    const res = validateWaiverConsent({
      scope: "account_signup",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(res.ok, true);
  });

  it("rejects account signup when HIPAA or medical waiver is unchecked", () => {
    const missingHipaa = validateWaiverConsent({
      scope: "account_signup",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: false,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(missingHipaa.ok, false);

    const missingMedical = validateWaiverConsent({
      scope: "account_signup",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: false,
    });
    assert.equal(missingMedical.ok, false);
  });

  it("requires both circle_id and caregiver authority attestation when creating a private care circle", () => {
    const missingAuthority = validateWaiverConsent({
      scope: "care_circle_create",
      circle_id: "circle-123",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(missingAuthority.ok, false);

    const missingCircleId = validateWaiverConsent({
      scope: "care_circle_create",
      circle_id: "",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: true,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(missingCircleId.ok, false);

    const validCircle = validateWaiverConsent({
      scope: "care_circle_create",
      circle_id: "circle-123",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: true,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(validCircle.ok, true);
  });

  it("validates care_circle_join waiver without requiring owner authority attestation", () => {
    const validJoin = validateWaiverConsent({
      scope: "care_circle_join",
      circle_id: "circle-123",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(validJoin.ok, true);

    const missingHipaaJoin = validateWaiverConsent({
      scope: "care_circle_join",
      circle_id: "circle-123",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: false,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    assert.equal(missingHipaaJoin.ok, false);
  });
});

describe("Care Circle Role Permissions", () => {
  it("enforces read/write/verify/manage boundaries per role", () => {
    assert.equal(canManageMembers("owner"), true);
    assert.equal(canVerifyRecords("owner"), true);
    assert.equal(canWriteToCircle("owner"), true);

    assert.equal(canManageMembers("primary_caregiver"), false);
    assert.equal(canVerifyRecords("primary_caregiver"), true);
    assert.equal(canWriteToCircle("primary_caregiver"), true);

    assert.equal(canManageMembers("contributor"), false);
    assert.equal(canVerifyRecords("contributor"), false);
    assert.equal(canWriteToCircle("contributor"), true);

    assert.equal(canManageMembers("viewer"), false);
    assert.equal(canVerifyRecords("viewer"), false);
    assert.equal(canWriteToCircle("viewer"), false);
  });
});
