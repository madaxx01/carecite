"use client";

import { useState } from "react";
import { Lock, Mail, ShieldCheck, User, X } from "lucide-react";
import { getAmplifyBackend, hasAmplifyBackendConfig } from "@/lib/amplify-client";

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
  const [mode, setMode] = useState<"signin" | "signup">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!open) return null;

  const backendReady = hasAmplifyBackendConfig();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);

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
        const res = await backend.auth.signUp.email({
          email: email.trim(),
          password,
          name: name.trim() || email.split("@")[0],
        });
        if (res.error) {
          setError(mapAuthError(res.error.code, res.error.message));
          return;
        }
        // Automatically sign in if session wasn't immediately returned
        if (!res.data?.session) {
          const signInRes = await backend.auth.signIn.email({
            email: email.trim(),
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
            onAuthenticated(signInRes.data.user);
            onClose();
            return;
          }
        }
        if (res.data?.user) {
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

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#0F2422]/50 p-4 backdrop-blur-xs">
      <div className="relative w-full max-w-md rounded-2xl border border-[#D8E2DF] bg-white p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign-in dialog"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[#5D726E] transition hover:bg-[#F1F5F4] hover:text-[#172321]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#E6F4F1] text-[#0F5C5C]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h2 className="font-editorial text-xl font-semibold text-[#132624]">
              {mode === "signup"
                ? "Create Your Private Care Circle"
                : "Sign In to CareCite"}
            </h2>
            <p className="text-xs text-[#556B67]">
              AWS Amplify Gen 3 Auth • Postgres Row-Level Security (RLS)
            </p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-xl bg-[#F2F6F5] p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "signup"
                ? "bg-white text-[#0F5C5C] shadow-xs"
                : "text-[#5B706C] hover:text-[#172321]"
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signin");
              setError(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "signin"
                ? "bg-white text-[#0F5C5C] shadow-xs"
                : "text-[#5B706C] hover:text-[#172321]"
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === "signup" && (
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#4D635F]">
                Caregiver Name
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#748B87]" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Sarah Vance"
                  className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] py-2 pl-9 pr-3 text-sm text-[#172321] outline-none transition focus:border-[#0F5C5C] focus:bg-white focus:ring-2 focus:ring-[#0F5C5C]/15"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#4D635F]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#748B87]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="caregiver@family.org"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] py-2 pl-9 pr-3 text-sm text-[#172321] outline-none transition focus:border-[#0F5C5C] focus:bg-white focus:ring-2 focus:ring-[#0F5C5C]/15"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#4D635F]">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#748B87]" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] py-2 pl-9 pr-3 text-sm text-[#172321] outline-none transition focus:border-[#0F5C5C] focus:bg-white focus:ring-2 focus:ring-[#0F5C5C]/15"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900">
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#0F5C5C] py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#0B4949] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy
              ? "Connecting to Amplify Auth..."
              : mode === "signup"
              ? "Create Private Account"
              : "Sign In"}
          </button>
        </form>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-[#667B77]">
          Every care circle you create is isolated by Postgres Row-Level Security
          (`auth.uid() = owner_id`) and protected by database-level CiteMem quote
          triggers.
        </p>
      </div>
    </div>
  );
}
