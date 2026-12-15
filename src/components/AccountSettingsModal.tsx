"use client";

import { useState } from "react";
import { KeyRound, ShieldAlert, Trash2, UserCog } from "lucide-react";
import { getAmplifyBackend, hasAmplifyBackendConfig } from "@/lib/amplify-client";
import { clearPendingSignupWaiver } from "@/lib/legal";
import { Modal } from "./AuthModal";

interface AccountSettingsModalProps {
  open: boolean;
  user: { id: string; email?: string; name?: string };
  ownedCircleCount: number;
  sharedCircleCount: number;
  onClose: () => void;
  onProfileUpdated: (updated: { id: string; email?: string; name?: string }) => Promise<void>;
  onAccountDeleted: () => Promise<void>;
}

type AccountTab = "profile" | "password" | "delete";

export function AccountSettingsModal({
  open,
  user,
  ownedCircleCount,
  sharedCircleCount,
  onClose,
  onProfileUpdated,
  onAccountDeleted,
}: AccountSettingsModalProps) {
  const [tab, setTab] = useState<AccountTab>("profile");

  // Profile tab
  const [name, setName] = useState(user.name ?? "");
  const [email, setEmail] = useState(user.email ?? "");
  const [emailPassword, setEmailPassword] = useState("");

  // Password tab
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Delete tab
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!open) return null;

  const emailChanged =
    email.trim().toLowerCase() !== (user.email ?? "").trim().toLowerCase();
  const nameChanged = name.trim() !== (user.name ?? "").trim();

  function switchTab(next: AccountTab) {
    setTab(next);
    setError(null);
    setSuccess(null);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!nameChanged && !emailChanged) {
      setSuccess("No changes to save.");
      return;
    }
    if (emailChanged && !emailPassword) {
      setError("Enter your current password to update your email address.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/account/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          currentPassword: emailChanged ? emailPassword : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: { id: string; email?: string; name?: string };
      };
      if (!res.ok || !data.user) {
        setError(data.error || "Could not update account details.");
        return;
      }
      setEmailPassword("");
      await onProfileUpdated(data.user);
      setSuccess(
        emailChanged
          ? "Profile and email updated across your account and care circles."
          : "Display name updated across your account and care circles."
      );
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    if (!hasAmplifyBackendConfig()) {
      setError("Amplify Gen 3 backend is not configured in this environment.");
      return;
    }

    setBusy(true);
    try {
      const backend = getAmplifyBackend();
      const res = await backend.auth.changePassword({
        currentPassword,
        newPassword,
      });
      if (res.error) {
        setError(
          res.error.code === "INVALID_PASSWORD" ||
            res.error.code === "INVALID_EMAIL_OR_PASSWORD"
            ? "Current password is incorrect."
            : res.error.message || "Could not change password."
        );
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Password updated successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change password.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (deleteConfirmText.trim() !== "DELETE") {
      setError("Please type DELETE in all caps to confirm.");
      return;
    }
    if (!deletePassword) {
      setError("Please enter your current password to confirm account deletion.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          password: deletePassword,
          confirmation: "DELETE",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not delete account.");
        return;
      }
      clearPendingSignupWaiver();
      if (hasAmplifyBackendConfig()) {
        await getAmplifyBackend().auth.signOut().catch(() => {});
      }
      await onAccountDeleted();
      onClose();
    } catch {
      setError("Could not reach the server to delete your account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Account settings" onClose={onClose} className="wide" busy={busy}>
      <p className="intro">
        Manage your CareCite profile, email, password, or permanently delete your account.
      </p>

      <div className="switch">
        <button
          type="button"
          disabled={busy}
          aria-pressed={tab === "profile"}
          onClick={() => switchTab("profile")}
        >
          <UserCog size={15} /> Profile
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={tab === "password"}
          onClick={() => switchTab("password")}
        >
          <KeyRound size={15} /> Password
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={tab === "delete"}
          onClick={() => switchTab("delete")}
        >
          <Trash2 size={15} /> Delete
        </button>
      </div>

      {tab === "profile" && (
        <form onSubmit={handleSaveProfile} className="form">
          <label>
            Caregiver name
            <input
              required
              autoComplete="name"
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
            />
          </label>
          <label>
            Email address
            <input
              required
              type="email"
              autoComplete="email"
              value={email}
              disabled={busy}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </label>
          {emailChanged && (
            <label>
              Current password (required to change email)
              <input
                required
                type="password"
                autoComplete="current-password"
                value={emailPassword}
                disabled={busy}
                onChange={(e) => setEmailPassword(e.target.value)}
                placeholder="Enter your current password"
              />
            </label>
          )}
          {error && <p className="notice error" role="alert">{error}</p>}
          {success && <p className="notice" role="status">{success}</p>}
          <button
            type="submit"
            className="btn primary"
            disabled={busy || (!nameChanged && !emailChanged)}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </form>
      )}

      {tab === "password" && (
        <form onSubmit={handleChangePassword} className="form">
          <label>
            Current password
            <input
              required
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={busy}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
            />
          </label>
          <label>
            New password
            <input
              required
              type="password"
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              disabled={busy}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </label>
          <label>
            Confirm new password
            <input
              required
              type="password"
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              disabled={busy}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
            />
          </label>
          {error && <p className="notice error" role="alert">{error}</p>}
          {success && <p className="notice" role="status">{success}</p>}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Updating…" : "Update password"}
          </button>
        </form>
      )}

      {tab === "delete" && (
        <form onSubmit={handleDeleteAccount} className="form">
          <section className="notice error">
            <h3>
              <ShieldAlert size={17} /> Permanent account deletion
            </h3>
            <p>
              Deleting <strong>{user.email}</strong> cannot be undone.
            </p>
            <ul className="delete-impact-list">
              <li>
                Your account credentials, active sessions, and HIPAA waiver records will be
                permanently removed.
              </li>
              <li>
                {ownedCircleCount > 0
                  ? `${ownedCircleCount} private care ${ownedCircleCount === 1 ? "circle" : "circles"} you own (and all notes/facts inside ${ownedCircleCount === 1 ? "it" : "them"}) will be permanently deleted.`
                  : "You do not currently own any private care circles."}
              </li>
              {sharedCircleCount > 0 && (
                <li>
                  You will be removed from {sharedCircleCount} shared care{" "}
                  {sharedCircleCount === 1 ? "circle" : "circles"} you joined. Sources you
                  contributed remain with each circle&apos;s owner so the family ledger stays
                  intact.
                </li>
              )}
            </ul>
          </section>
          <label>
            Current password
            <input
              required
              type="password"
              autoComplete="current-password"
              value={deletePassword}
              disabled={busy}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Enter your current password"
            />
          </label>
          <label>
            Type DELETE to confirm
            <input
              required
              value={deleteConfirmText}
              disabled={busy}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
            />
          </label>
          {error && <p className="notice error" role="alert">{error}</p>}
          <button
            type="submit"
            className="btn danger-solid"
            disabled={busy || deleteConfirmText.trim() !== "DELETE" || !deletePassword}
          >
            <Trash2 size={16} /> {busy ? "Deleting account…" : "Delete account permanently"}
          </button>
        </form>
      )}
    </Modal>
  );
}
