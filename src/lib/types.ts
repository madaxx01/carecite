export type SourceOrigin =
  | "doctor_note"
  | "pharmacy"
  | "caregiver_text"
  | "portal_summary"
  | "discharge";

export type FactCategory =
  | "medication"
  | "allergy"
  | "doctor_order"
  | "routine"
  | "symptom";

export type FactStatus = "tentative" | "active" | "verified" | "refuted";

export type GuardrailEventType =
  | "quote_gate_blocked"
  | "verified_lock_blocked"
  | "self_repaired";

export interface CareCircle {
  id: string;
  owner_id?: string;
  patient_name: string;
  patient_dob: string;
  primary_physician: string;
  pharmacy_info: string;
  emergency_contact: string;
  care_summary: string;
  created_at: string;
  updated_at: string;
}

export interface CareSource {
  id: string;
  circle_id: string;
  origin: SourceOrigin;
  author_name: string;
  title: string;
  body: string;
  observed_at: string;
  created_at: string;
}

export interface CareFact {
  id: string;
  circle_id: string;
  source_id: string;
  fact_key: string;
  category: FactCategory;
  revision: number;
  title: string;
  value_text: string;
  status: FactStatus;
  evidence_quote: string;
  quote_start: number;
  quote_end: number;
  supersedes_id: string | null;
  is_current: boolean;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
}

export interface BasedOnSnapshot {
  fact_id: string;
  fact_key: string;
  revision: number;
  title: string;
  value_text: string;
  status: FactStatus;
  category: FactCategory;
}

export interface HandoffCard {
  id: string;
  circle_id: string;
  summary_text: string;
  critical_alerts: string[];
  based_on_fact_ids: BasedOnSnapshot[];
  is_stale: boolean;
  stale_reason: string | null;
  model_id: string;
  generated_at: string;
  updated_at: string;
}

export interface GuardrailEvent {
  id: string;
  circle_id: string;
  event_type: GuardrailEventType;
  proposed_fact_key: string;
  proposed_claim: string;
  proposed_quote: string;
  reason: string;
  source_id: string | null;
  created_at: string;
}

export interface ProposedFactChange {
  fact_key: string;
  category: FactCategory;
  title: string;
  value_text: string;
  status: FactStatus;
  evidence_quote: string;
  rationale?: string;
}

export interface VerifiedProposalResult {
  proposal: ProposedFactChange;
  quote_start: number;
  quote_end: number;
  repaired?: boolean;
  conflict?: {
    existing_fact_id: string;
    existing_revision: number;
    existing_value: string;
    existing_status: FactStatus;
    reason: string;
  };
}

export interface BlockedProposalResult {
  proposal: ProposedFactChange;
  event_type: GuardrailEventType;
  reason: string;
}

export interface ExtractionApiResponse {
  model_id: string;
  repair_attempts: number;
  accepted: VerifiedProposalResult[];
  blocked: BlockedProposalResult[];
  conflicts: VerifiedProposalResult[];
  fallback_used?: boolean;
  note?: string;
}

export interface StaleDiffItem {
  kind: "added" | "updated" | "status_changed" | "refuted";
  fact_key: string;
  title: string;
  category: FactCategory;
  previous_revision?: number;
  previous_value?: string;
  previous_status?: FactStatus;
  current_revision: number;
  current_value: string;
  current_status: FactStatus;
  evidence_quote: string;
  source_id: string;
}

export type WaiverConsentScope =
  | "account_signup"
  | "care_circle_create"
  | "care_circle_join";

export type CircleRole =
  | "owner"
  | "primary_caregiver"
  | "contributor"
  | "viewer";

export type InvitableCircleRole = "primary_caregiver" | "contributor" | "viewer";

export interface CareCircleMember {
  id: string;
  circle_id: string;
  user_id: string;
  email: string;
  display_name: string;
  role: CircleRole;
  invited_by: string | null;
  waiver_version: string | null;
  waiver_accepted_at: string | null;
  joined_at: string;
}

export interface CareCircleInvite {
  id: string;
  circle_id: string;
  created_by: string;
  invite_code: string;
  invitee_label: string;
  role: InvitableCircleRole;
  expires_at: string;
  revoked_at: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  created_at: string;
}

export interface CircleInvitePreview {
  valid: boolean;
  reason: string;
  circle_id: string | null;
  patient_name: string;
  role: InvitableCircleRole | "";
  invited_by_name: string;
  expires_at: string | null;
}

export interface WaiverConsent {
  id: string;
  owner_id?: string;
  circle_id: string | null;
  scope: WaiverConsentScope;
  waiver_version: string;
  hipaa_non_covered_acknowledged: boolean;
  caregiver_authority_attested: boolean;
  medical_disclaimer_acknowledged: boolean;
  accepted_at: string;
}

export interface WaiverConsentInput {
  scope: WaiverConsentScope;
  circle_id?: string | null;
  waiver_version?: string;
  hipaa_non_covered_acknowledged: boolean;
  caregiver_authority_attested: boolean;
  medical_disclaimer_acknowledged: boolean;
}

export interface CareCircleBundle {
  circle: CareCircle;
  sources: CareSource[];
  facts: CareFact[];
  handoff: HandoffCard;
  guardrails: GuardrailEvent[];
  waiverConsent?: WaiverConsent | null;
  members?: CareCircleMember[];
  currentUserRole?: CircleRole;
}
