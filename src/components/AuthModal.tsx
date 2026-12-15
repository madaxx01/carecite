"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ShieldCheck, X } from "lucide-react";
import { getAmplifyBackend, hasAmplifyBackendConfig } from "@/lib/amplify-client";
import { recordWaiverConsent } from "@/lib/care-repository";
import {
  clearPendingSignupWaiver,
  HIPAA_WAIVER_VERSION,
  savePendingSignupWaiver,
} from "@/lib/legal";
import { HipaaWaiverModal } from "./HipaaWaiverModal";

// Native dialogs keep keyboard focus inside the active panel and restore it on close.
export function Modal({
  title, children, onClose, className = "", busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={`modal no-print ${className}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="dialog-body">
        <div className="dialog-heading">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: { id: string; email?: string; name?: string }) => void;
}

function mapAuthError(code?: string, message?: string): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Incorrect email or password. Please check and try again.";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with this email already exists. Switch to Sign In instead.";
    case "PASSWORD_TOO_SHORT":
      return "Password must be at least 8 characters long.";
    case "EMAIL_NOT_VERIFIED":
      return "Please check your email inbox to verify your account before signing in.";
    default:
      if (message?.toLowerCase().includes("failed to fetch")) {
        return "Could not reach the AWS Amplify Gen 3 auth backend. Please try again in a moment.";
      }
      return message || "Sign-in failed. Please try again.";
  }
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [waiverModalOpen, setWaiverModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!open) return null;

  const backendReady = hasAmplifyBackendConfig();

  async function persistSignupWaiver() {
    const res = await recordWaiverConsent({
      scope: "account_signup",
      waiver_version: HIPAA_WAIVER_VERSION,
      hipaa_non_covered_acknowledged: true,
      caregiver_authority_attested: false,
      medical_disclaimer_acknowledged: true,
    });
    if (!res.error) {
      clearPendingSignupWaiver();
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (mode === "signup" && !waiverAccepted) {
      setError(
        "Please review and accept the HIPAA Notice & Liability Waiver before creating an account."
      );
      return;
    }

    if (!backendReady) {
      setError(
        "Amplify Gen 3 backend environment variables are not active in this local preview. Run via `aws amplifygen3 local run` or the deployed Amplify URL."
      );
      return;
    }

    setBusy(true);
    try {
      const backend = getAmplifyBackend();
      if (mode === "signup") {
        const trimmedEmail = email.trim();
        const res = await backend.auth.signUp.email({
          email: trimmedEmail,
          password,
          name: name.trim() || trimmedEmail.split("@")[0],
        });
        if (res.error) {
          setError(mapAuthError(res.error.code, res.error.message));
          return;
        }
        // Save pending waiver so it is persisted even if email verification delays the session
        savePendingSignupWaiver(trimmedEmail);

        // Automatically sign in if session wasn't immediately returned
        if (!res.data?.session) {
          const signInRes = await backend.auth.signIn.email({
            email: trimmedEmail,
            password,
          });
          if (signInRes.error) {
            if (signInRes.error.code === "EMAIL_NOT_VERIFIED") {
              setInfo(
                "Account created! Check your email inbox to verify your address, then sign in."
              );
              setMode("signin");
              return;
            }
            setError(mapAuthError(signInRes.error.code, signInRes.error.message));
            return;
          }
          if (signInRes.data?.user) {
            await persistSignupWaiver();
            onAuthenticated(signInRes.data.user);
            onClose();
            return;
          }
        }
        if (res.data?.user) {
          await persistSignupWaiver();
          onAuthenticated(res.data.user);
          onClose();
        }
      } else {
        const res = await backend.auth.signIn.email({
          email: email.trim(),
          password,
        });
        if (res.error) {
          setError(mapAuthError(res.error.code, res.error.message));
          return;
        }
        if (res.data?.user) {
          onAuthenticated(res.data.user);
          onClose();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  const signingIn = mode === "signin";
  return (
    <>
      <Modal title={signingIn ? "Sign in to CareCite" : "Create your account"} onClose={onClose} busy={busy}>
        <p className="intro">Keep your family’s records in a private care circle.</p>
        <div className="switch">
          {(["signin", "signup"] as const).map((option) => (
            <button
              key={option}
              type="button"
              disabled={busy}
              aria-pressed={mode === option}
              onClick={() => {
                setMode(option);
                setError(null);
                setInfo(null);
              }}
            >
              {option === "signin" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>
        <form onSubmit={handleSubmit} className="form">
          {!signingIn && (
            <label>
              Caregiver name
              <input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
            </label>
          )}
          <label>
            Email address
            <input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          </label>
          <label>
            Password
            <input
              required type="password" minLength={8} value={password}
              autoComplete={signingIn ? "current-password" : "new-password"}
              onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters"
            />
          </label>
          {!signingIn && (
            <div className="consent-box">
              <label className="consent-check">
                <input
                  type="checkbox"
                  checked={waiverAccepted}
                  disabled={busy}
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
                  . I understand CareCite is <strong>not</strong> a HIPAA-covered entity or
                  official medical record, does not provide medical advice, and uses AWS &amp;
                  Amazon Bedrock to process notes I submit.
                </span>
              </label>
            </div>
          )}
          {error && <p className="notice error" role="alert">{error}</p>}
          {info && <p className="notice" role="status">{info}</p>}
          <button type="submit" disabled={busy || (!signingIn && !waiverAccepted)} className="btn primary">
            {busy ? "Connecting…" : signingIn ? "Sign in" : "Create account"}
          </button>
        </form>
        <p className="caption inline-note"><ShieldCheck size={16} /> Account access is managed by AWS Amplify.</p>
      </Modal>
      <HipaaWaiverModal
        open={waiverModalOpen}
        onClose={() => setWaiverModalOpen(false)}
        onAccept={!signingIn ? () => setWaiverAccepted(true) : undefined}
      />
    </>
  );
}
