"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { HIPAA_WAIVER_VERSION } from "@/lib/legal";
import { Modal } from "./AuthModal";
import { HipaaWaiverModal } from "./HipaaWaiverModal";

interface NewCircleModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: {
    patient_name: string;
    patient_dob: string;
    primary_physician: string;
    pharmacy_info: string;
    emergency_contact: string;
    care_summary: string;
    hipaa_non_covered_acknowledged: boolean;
    caregiver_authority_attested: boolean;
    medical_disclaimer_acknowledged: boolean;
    waiver_version: string;
  }) => Promise<void>;
  onSeedSample: () => Promise<void>;
}

export function NewCircleModal({
  open,
  onClose,
  onCreate,
  onSeedSample,
}: NewCircleModalProps) {
  const [patientName, setPatientName] = useState("");
  const [patientDob, setPatientDob] = useState("");
  const [physician, setPhysician] = useState("");
  const [pharmacy, setPharmacy] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [careSummary, setCareSummary] = useState("");
  const [hipaaAccepted, setHipaaAccepted] = useState(false);
  const [authorityAttested, setAuthorityAttested] = useState(false);
  const [waiverModalOpen, setWaiverModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const canCreate = Boolean(patientName.trim()) && hipaaAccepted && authorityAttested;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!patientName.trim()) return;
    if (!hipaaAccepted || !authorityAttested) {
      setError(
        "Please accept the HIPAA Notice & Liability Waiver and confirm caregiver permission before creating a private care circle."
      );
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onCreate({
        patient_name: patientName,
        patient_dob: patientDob,
        primary_physician: physician,
        pharmacy_info: pharmacy,
        emergency_contact: emergencyContact,
        care_summary: careSummary,
        hipaa_non_covered_acknowledged: hipaaAccepted,
        caregiver_authority_attested: authorityAttested,
        medical_disclaimer_acknowledged: hipaaAccepted,
        waiver_version: HIPAA_WAIVER_VERSION,
      });
      setPatientName("");
      setPatientDob("");
      setPhysician("");
      setPharmacy("");
      setEmergencyContact("");
      setCareSummary("");
      setHipaaAccepted(false);
      setAuthorityAttested(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the circle.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSeed() {
    setError(null);
    setBusy(true);
    try {
      await onSeedSample();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the circle.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal title="New care circle" onClose={onClose} className="wide" busy={busy}>
        <p className="intro">Create a private space for someone you care for.</p>
        <form onSubmit={handleSubmit} className="form">
          <div className="fields">
            <label>
              Full name (required)
              <input required value={patientName} onChange={(e) => setPatientName(e.target.value)} placeholder="Patient’s name" />
            </label>
            <label>
              Date of birth or age
              <input value={patientDob} onChange={(e) => setPatientDob(e.target.value)} placeholder="MM/DD/YYYY or age" />
            </label>
          </div>
          <label>
            Primary physician
            <input value={physician} onChange={(e) => setPhysician(e.target.value)} placeholder="Name and phone number" />
          </label>
          <label>
            Pharmacy
            <input value={pharmacy} onChange={(e) => setPharmacy(e.target.value)} placeholder="Name and phone number" />
          </label>
          <label>
            Emergency contact
            <input value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} placeholder="Name, relationship and phone number" />
          </label>
          <label>
            Care summary
            <textarea rows={2} value={careSummary} onChange={(e) => setCareSummary(e.target.value)} placeholder="What should caregivers know?" />
          </label>
          <div className="consent-box">
            <p className="consent-heading">Required privacy &amp; authorization acknowledgments</p>
            <label className="consent-check">
              <input
                type="checkbox"
                checked={hipaaAccepted}
                disabled={busy}
                onChange={(e) => setHipaaAccepted(e.target.checked)}
              />
              <span>
                I understand CareCite is <strong>not</strong> a HIPAA-covered entity, EHR, or
                source of medical advice, and I accept the{" "}
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => setWaiverModalOpen(true)}
                >
                  HIPAA Notice &amp; Liability Waiver
                </button>
                .
              </span>
            </label>
            <label className="consent-check">
              <input
                type="checkbox"
                checked={authorityAttested}
                disabled={busy}
                onChange={(e) => setAuthorityAttested(e.target.checked)}
              />
              <span>
                I confirm I am the patient, have the patient&apos;s express permission, or hold
                legal authority (such as a healthcare proxy or Power of Attorney) to record and
                coordinate their care notes here.
              </span>
            </label>
          </div>
          {error && <p className="notice error" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={busy || !canCreate}>
            {busy ? "Creating…" : "Create private circle"}
          </button>
        </form>
        <button type="button" disabled={busy} onClick={handleSeed} className="text-link sample-link">
          Import Eleanor’s fictional sample circle instead <ArrowUpRight size={16} />
        </button>
      </Modal>
      <HipaaWaiverModal
        open={waiverModalOpen}
        onClose={() => setWaiverModalOpen(false)}
        onAccept={() => setHipaaAccepted(true)}
      />
    </>
  );
}
