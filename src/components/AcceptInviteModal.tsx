"use client";

import { useEffect, useState } from "react";
import { LogIn, ShieldAlert, UserPlus } from "lucide-react";
import { hasAmplifyBackendConfig } from "@/lib/amplify-client";
import { acceptCircleInvite, previewCircleInvite } from "@/lib/care-repository";
import { HIPAA_WAIVER_VERSION } from "@/lib/legal";
import { CIRCLE_ROLE_META } from "@/lib/roles";
import type { CircleInvitePreview, CircleRole } from "@/lib/types";
import { Modal } from "./AuthModal";
import { HipaaWaiverModal } from "./HipaaWaiverModal";

interface AcceptInviteModalProps {
  inviteCode: string | null;
  user: { id: string; email?: string; name?: string } | null;
  onClose: () => void;
  onRequestAuth: () => void;
  onJoined: (result: {
    circle_id: string;
    patient_name: string;
    role: CircleRole;
    already_member: boolean;
  }) => Promise<void>;
}

export function AcceptInviteModal({
  inviteCode,
  user,
  onClose,
  onRequestAuth,
  onJoined,
}: AcceptInviteModalProps) {
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [preview, setPreview] = useState<CircleInvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [authorityAttested, setAuthorityAttested] = useState(false);
  const [waiverModalOpen, setWaiverModalOpen] = useState(false);

  useEffect(() => {
    if (!inviteCode) return;
    let active = true;
    async function loadPreview() {
      if (!hasAmplifyBackendConfig()) {
        setError("Connect to the Amplify Gen 3 backend to accept care circle invites.");
        return;
      }
      setLoading(true);
      setError(null);
      setPreview(null);
      try {
        const res = await previewCircleInvite(inviteCode!);
        if (!active) return;
        if (res.error) {
          setError(res.error);
        } else {
          setPreview(res.preview);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadPreview();
    return () => {
      active = false;
    };
  }, [inviteCode]);

  if (!inviteCode) return null;

  async function handleJoin() {
    if (!inviteCode || !waiverAccepted || !authorityAttested) return;
    setJoining(true);
    setError(null);
    try {
      const { result, error: joinErr } = await acceptCircleInvite({
        inviteCode,
        waiverVersion: HIPAA_WAIVER_VERSION,
        hipaaAcknowledged: waiverAccepted,
        medicalAcknowledged: waiverAccepted,
        caregiverAuthorityAttested: authorityAttested,
      });
      if (joinErr || !result) {
        setError(joinErr || "Could not join care circle.");
        return;
      }
      await onJoined(result);
    } finally {
      setJoining(false);
    }
  }

  const roleMeta = preview?.role ? CIRCLE_ROLE_META[preview.role] : null;

  return (
    <>
      <Modal
        title="Join care circle"
        onClose={onClose}
        className="wide"
        busy={joining}
      >
        {loading ? (
          <p className="intro">Checking your care circle invitation…</p>
        ) : error ? (
          <>
            <p className="notice error" role="alert">
              {error}
            </p>
            <div className="button-row">
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : preview && !preview.valid ? (
          <>
            <section className="notice warning">
              <h3>
                <ShieldAlert size={17} /> Invite unavailable
              </h3>
              <p>{preview.reason || "This invite link is no longer valid."}</p>
            </section>
            <div className="button-row">
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : preview ? (
          <div className="form">
            <p className="intro">
              <strong>{preview.invited_by_name}</strong> invited you to help coordinate care for{" "}
              <strong>{preview.patient_name}</strong>.
            </p>

            {roleMeta && (
              <div className="notice">
                <div className="font-semibold">Assigned role: {roleMeta.label}</div>
                <p>{roleMeta.description}</p>
              </div>
            )}

            {!user ? (
              <>
                <p className="caption">
                  Sign in or create a CareCite account first. You&apos;ll come right back here to
                  accept this invitation.
                </p>
                <div className="button-row">
                  <button type="button" className="btn primary" onClick={onRequestAuth}>
                    <LogIn size={16} /> Sign in or create account
                  </button>
                  <button type="button" className="btn" onClick={onClose}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="caption">
                  Joining as <strong>{user.name || user.email}</strong>
                </p>
                <div className="consent-box">
                  <p className="consent-heading">Required privacy &amp; authorization acknowledgments</p>
                  <label className="consent-check">
                    <input
                      type="checkbox"
                      checked={waiverAccepted}
                      disabled={joining}
                      onChange={(e) => setWaiverAccepted(e.target.checked)}
                    />
                    <span>
                      I have read and accept the{" "}
                      <button
                        type="button"
                        className="inline-link"
                        onClick={() => setWaiverModalOpen(true)}
                      >
                        HIPAA Notice &amp; Liability Waiver
                      </button>
                      . I understand CareCite is <strong>not</strong> a HIPAA-covered medical
                      record or medical advice, and that my acknowledgment is logged for this care
                      circle.
                    </span>
                  </label>
                  <label className="consent-check">
                    <input
                      type="checkbox"
                      checked={authorityAttested}
                      disabled={joining}
                      onChange={(e) => setAuthorityAttested(e.target.checked)}
                    />
                    <span>
                      I confirm I am authorized by the patient or circle owner (as a caregiver,
                      family member, or healthcare proxy) to view and coordinate{" "}
                      <strong>{preview.patient_name}</strong>&apos;s care notes here.
                    </span>
                  </label>
                </div>
                <div className="button-row">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={joining || !waiverAccepted || !authorityAttested}
                    onClick={handleJoin}
                  >
                    <UserPlus size={16} /> {joining ? "Joining…" : `Join ${preview.patient_name}’s circle`}
                  </button>
                  <button type="button" className="btn" disabled={joining} onClick={onClose}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </Modal>
      <HipaaWaiverModal
        open={waiverModalOpen}
        onClose={() => setWaiverModalOpen(false)}
        onAccept={() => setWaiverAccepted(true)}
      />
    </>
  );
}
