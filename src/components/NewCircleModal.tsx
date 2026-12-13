"use client";

import { useState } from "react";
import { HeartHandshake, Sparkles, X } from "lucide-react";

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
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!patientName.trim()) return;
    setBusy(true);
    try {
      await onCreate({
        patient_name: patientName,
        patient_dob: patientDob,
        primary_physician: physician,
        pharmacy_info: pharmacy,
        emergency_contact: emergencyContact,
        care_summary: careSummary,
      });
      setPatientName("");
      setPatientDob("");
      setPhysician("");
      setPharmacy("");
      setEmergencyContact("");
      setCareSummary("");
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleSeed() {
    setBusy(true);
    try {
      await onSeedSample();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#0F2422]/50 p-4 backdrop-blur-xs">
      <div className="relative w-full max-w-lg rounded-2xl border border-[#D8E2DF] bg-white p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close new care circle dialog"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[#5D726E] transition hover:bg-[#F1F5F4]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E6F4F1] text-[#0F5C5C]">
            <HeartHandshake className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-editorial text-xl font-semibold text-[#132624]">
              New Private Care Circle
            </h2>
            <p className="text-xs text-[#556B67]">
              Stored in AWS Amplify Gen 3 Managed Postgres with strict RLS
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleSeed}
          className="mb-5 flex w-full items-center justify-between rounded-xl border border-[#B8DDD5] bg-[#EEF8F5] px-4 py-3 text-left transition hover:bg-[#E1F3EE] disabled:opacity-60"
        >
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#0F5C5C]">
              <Sparkles className="h-4 w-4" />
              Import &ldquo;Eleanor Vance&rdquo; Sample into My Postgres
            </div>
            <p className="mt-0.5 text-xs text-[#3C625D]">
              Populates 4 logged sources, 7 quote-backed facts &amp; 1 ER card into your private database.
            </p>
          </div>
          <span className="shrink-0 rounded-lg bg-[#0F5C5C] px-2.5 py-1 text-xs font-semibold text-white">
            1-Click Seed
          </span>
        </button>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
                Patient / Loved One Name *
              </label>
              <input
                type="text"
                required
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="e.g., Robert Miller"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
                DOB / Age
              </label>
              <input
                type="text"
                value={patientDob}
                onChange={(e) => setPatientDob(e.target.value)}
                placeholder="e.g., 08/19/1945 (Age 81)"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
              Primary Physician
            </label>
            <input
              type="text"
              value={physician}
              onChange={(e) => setPhysician(e.target.value)}
              placeholder="Dr. Elena Brooks, MD — (555) 234-5678"
              className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
                Pharmacy
              </label>
              <input
                type="text"
                value={pharmacy}
                onChange={(e) => setPharmacy(e.target.value)}
                placeholder="Main St Pharmacy (555-0199)"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
                Emergency Contact
              </label>
              <input
                type="text"
                value={emergencyContact}
                onChange={(e) => setEmergencyContact(e.target.value)}
                placeholder="Alex Miller (Son) — 555-0144"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#4D635F]">
              Brief Care Focus
            </label>
            <input
              type="text"
              value={careSummary}
              onChange={(e) => setCareSummary(e.target.value)}
              placeholder="Post-hospital recovery & daily medication tracking"
              className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C] focus:bg-white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#D4DFDC] px-4 py-2 text-sm font-medium text-[#4A605C] hover:bg-[#F3F6F5]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-[#0F5C5C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0B4949] disabled:opacity-60"
            >
              {busy ? "Creating..." : "Create Private Circle"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
