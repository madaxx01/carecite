"use client";

import { CheckCircle2, ShieldAlert } from "lucide-react";
import {
  HIPAA_WAIVER_EFFECTIVE_DATE,
  HIPAA_WAIVER_SECTIONS,
  HIPAA_WAIVER_VERSION,
} from "@/lib/legal";
import type { WaiverConsent } from "@/lib/types";
import { Modal } from "./AuthModal";

interface HipaaWaiverModalProps {
  open: boolean;
  onClose: () => void;
  onAccept?: () => void;
  recordedConsent?: WaiverConsent | null;
}

function formatAcceptedDate(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function HipaaWaiverModal({
  open,
  onClose,
  onAccept,
  recordedConsent,
}: HipaaWaiverModalProps) {
  if (!open) return null;

  return (
    <Modal title="HIPAA Notice & Liability Waiver" onClose={onClose} className="wide">
      <p className="caption waiver-meta">
        Version {HIPAA_WAIVER_VERSION} · Effective {HIPAA_WAIVER_EFFECTIVE_DATE}
      </p>

      <section className="notice warning waiver-callout">
        <h3>
          <ShieldAlert size={17} /> Not a HIPAA-covered service or medical record
        </h3>
        <p>
          CareCite helps families organize caregiver notes with quote provenance. It is{" "}
          <span className="font-bold">not</span> a HIPAA-covered entity, Business Associate, or
          EHR, and does not provide medical advice.
        </p>
      </section>

      {recordedConsent && (
        <div className="notice waiver-recorded">
          <div className="inline-flex items-center gap-1.5 font-semibold">
            <CheckCircle2 size={16} /> Waiver accepted and logged
          </div>
          <p>
            Recorded {formatAcceptedDate(recordedConsent.accepted_at)} (v{recordedConsent.waiver_version}
            {recordedConsent.caregiver_authority_attested ? " · Patient permission attested" : ""})
          </p>
        </div>
      )}

      <div className="waiver-sections">
        {HIPAA_WAIVER_SECTIONS.map((section) => (
          <section key={section.id} className="waiver-section">
            <h3>{section.heading}</h3>
            <p>{section.body}</p>
          </section>
        ))}
      </div>

      <p className="caption waiver-footnote">
        Eleanor Vance&apos;s public demo circle uses fictional sample data. Private care circles
        record your waiver acceptance and caregiver authority attestation in your account database.
        This notice is provided for user transparency and does not constitute legal advice.
      </p>

      <div className="button-row">
        {onAccept ? (
          <>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onAccept();
                onClose();
              }}
            >
              I understand &amp; accept
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </>
        ) : (
          <button type="button" className="btn primary" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </Modal>
  );
}
