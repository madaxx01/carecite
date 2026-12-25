import type { WaiverConsentInput } from "./types";

export const HIPAA_WAIVER_VERSION = "2026-12-15-v1";
export const HIPAA_WAIVER_EFFECTIVE_DATE = "December 15, 2026";
export const PENDING_SIGNUP_WAIVER_KEY = "carecite_pending_signup_waiver_v1";

export interface WaiverSection {
  id: string;
  heading: string;
  body: string;
}

export const HIPAA_WAIVER_SECTIONS: WaiverSection[] = [
  {
    id: "non-hipaa",
    heading: "1. Not a HIPAA-Covered Entity or Official Medical Record",
    body: "CareCite is a personal family caregiving and coordination tool. CareCite is not a healthcare provider, health plan, healthcare clearinghouse, or Business Associate under the Health Insurance Portability and Accountability Act (HIPAA, 45 CFR Parts 160 & 164), and does not execute a Business Associate Agreement (BAA). Information you enter into CareCite is not an official Electronic Health Record (EHR) and is not governed by HIPAA's statutory privacy or security rules.",
  },
  {
    id: "voluntary-ai",
    heading: "2. Voluntary Health Notes & Cloud / AI Processing",
    body: "Any care notes, visit summaries, pharmacy labels, or family messages you choose to record in a private care circle are stored in your account-scoped AWS Amplify Postgres database (protected by Row-Level Security) and transmitted to Amazon Bedrock to extract quote-backed updates and build shift handoff summaries. Please avoid pasting unnecessary sensitive identifiers such as Social Security numbers, financial account numbers, or insurance policy/member IDs.",
  },
  {
    id: "caregiver-authority",
    heading: "3. Caregiver Permission & Patient Authorization",
    body: "Before creating a private care circle or logging health information about another person (such as an aging parent or relative), you confirm that you are either the patient, have the patient's express permission, or hold valid legal authority (such as a Healthcare Power of Attorney, healthcare proxy, or legal guardianship) to record and coordinate their care. Note that obtaining medical records directly from a doctor, clinic, or hospital still requires that provider's official HIPAA Authorization form.",
  },
  {
    id: "not-medical-advice",
    heading: "4. Not Medical Advice — Clinician Verification Required",
    body: "CareCite and its AI-assisted summaries are organizational aids only and do not provide medical advice, clinical diagnosis, or treatment recommendations. Even with verbatim quote verification and stale-card alerts, you agree to confirm all medication changes, dosages, allergies, and care orders directly with a licensed physician, nurse, or pharmacist, and to call 911 or seek emergency care in any medical emergency.",
  },
  {
    id: "waiver-release",
    heading: "5. Voluntary Use, Assumption of Risk & Waiver",
    body: "By creating an account or private care circle, you acknowledge that you use CareCite voluntarily and at your own discretion, waive any claim that CareCite operates as a HIPAA-covered entity or healthcare provider, and agree not to hold CareCite or its contributors liable for clinical decisions made without independent verification from a licensed clinician.",
  },
];

export const HANDOFF_PRINT_DISCLAIMER =
  "Family caregiver coordination summary — not an official medical record (non-HIPAA) and not medical advice. Verify all medications, allergies, and orders with a licensed clinician.";

export const SOURCE_PRIVACY_REMINDER =
  "CareCite is not HIPAA-covered and sends submitted text to Amazon Bedrock for quote extraction. Avoid pasting SSNs, insurance IDs, or financial numbers.";

export type WaiverValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Enforces the exact same waiver acknowledgment invariants on the client/tests
 * that `public.waiver_consents` enforces via Postgres CHECK constraints.
 */
export function validateWaiverConsent(
  input: WaiverConsentInput
): WaiverValidationResult {
  const version = (input.waiver_version ?? HIPAA_WAIVER_VERSION).trim();
  if (!version) {
    return { ok: false, reason: "Waiver version is required." };
  }
  if (!input.hipaa_non_covered_acknowledged) {
    return {
      ok: false,
      reason:
        "You must acknowledge that CareCite is not a HIPAA-covered entity or official medical record.",
    };
  }
  if (!input.medical_disclaimer_acknowledged) {
    return {
      ok: false,
      reason:
        "You must acknowledge the non-medical-advice disclaimer and liability waiver.",
    };
  }
  if (input.scope === "care_circle_create" || input.scope === "care_circle_join") {
    if (!input.circle_id || !input.circle_id.trim()) {
      return {
        ok: false,
        reason: "A care circle ID is required to record circle-level consent.",
      };
    }
    if (!input.caregiver_authority_attested) {
      return {
        ok: false,
        reason:
          input.scope === "care_circle_create"
            ? "You must confirm you are the patient, have the patient's permission, or hold legal authority (such as a healthcare proxy or POA) before creating a private care circle."
            : "You must confirm you are authorized by the patient or circle owner to participate in coordinating this person's care before joining.",
      };
    }
  }
  return { ok: true };
}

export interface PendingSignupWaiver {
  email: string;
  waiver_version: string;
  accepted_at: string;
}

export function savePendingSignupWaiver(email: string) {
  if (typeof window === "undefined") return;
  try {
    const payload: PendingSignupWaiver = {
      email: email.trim().toLowerCase(),
      waiver_version: HIPAA_WAIVER_VERSION,
      accepted_at: new Date().toISOString(),
    };
    window.localStorage.setItem(PENDING_SIGNUP_WAIVER_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function readPendingSignupWaiver(): PendingSignupWaiver | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PENDING_SIGNUP_WAIVER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingSignupWaiver>;
    if (!parsed?.email || !parsed?.waiver_version) return null;
    return {
      email: parsed.email,
      waiver_version: parsed.waiver_version,
      accepted_at: parsed.accepted_at || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearPendingSignupWaiver() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PENDING_SIGNUP_WAIVER_KEY);
  } catch {
    // Ignore storage errors
  }
}
