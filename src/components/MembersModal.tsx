"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Link2,
  LogOut,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  createCircleInvite,
  listCircleInvites,
  listCircleMembers,
  removeCircleMember,
  revokeCircleInvite,
  updateCircleMemberRole,
} from "@/lib/care-repository";
import { canManageMembers, CIRCLE_ROLE_META, INVITABLE_ROLES } from "@/lib/roles";
import type {
  CareCircleInvite,
  CareCircleMember,
  CircleRole,
  InvitableCircleRole,
} from "@/lib/types";
import { Modal } from "./AuthModal";

interface MembersModalProps {
  open: boolean;
  demo: boolean;
  circleId: string;
  patientName: string;
  currentUserId: string | null;
  currentUserRole?: CircleRole;
  initialMembers?: CareCircleMember[];
  onClose: () => void;
  onMembersChanged: () => Promise<void>;
  onLeftCircle: () => Promise<void>;
  onOpenAuth?: () => void;
}

const DEMO_MEMBERS: CareCircleMember[] = [
  {
    id: "demo-owner",
    circle_id: "demo",
    user_id: "demo-sarah",
    email: "sarah.vance@example.com",
    display_name: "Sarah Vance (Daughter)",
    role: "owner",
    invited_by: null,
    waiver_version: "2026-12-15-v1",
    waiver_accepted_at: "2026-12-13T14:00:00Z",
    joined_at: "2026-12-13T14:00:00Z",
  },
  {
    id: "demo-contrib",
    circle_id: "demo",
    user_id: "demo-mark",
    email: "mark.vance@example.com",
    display_name: "Mark Vance (Son)",
    role: "contributor",
    invited_by: "demo-sarah",
    waiver_version: "2026-12-15-v1",
    waiver_accepted_at: "2026-12-13T15:30:00Z",
    joined_at: "2026-12-13T15:30:00Z",
  },
];

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function buildInviteUrl(code: string) {
  if (typeof window === "undefined") return `/?invite=${code}`;
  return `${window.location.origin}/?invite=${encodeURIComponent(code)}`;
}

export function MembersModal({
  open,
  demo,
  circleId,
  patientName,
  currentUserId,
  currentUserRole,
  initialMembers,
  onClose,
  onMembersChanged,
  onLeftCircle,
  onOpenAuth,
}: MembersModalProps) {
  const [members, setMembers] = useState<CareCircleMember[]>(
    demo ? DEMO_MEMBERS : (initialMembers ?? [])
  );
  const [invites, setInvites] = useState<CareCircleInvite[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteLabel, setInviteLabel] = useState("");
  const [inviteRole, setInviteRole] = useState<InvitableCircleRole>("contributor");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [latestInvite, setLatestInvite] = useState<CareCircleInvite | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isOwner = !demo && canManageMembers(currentUserRole);

  useEffect(() => {
    if (!open || demo) return;
    let cancelled = false;

    async function fetchMembersAndInvites() {
      setLoading(true);
      setError(null);
      try {
        const membersRes = await listCircleMembers(circleId);
        if (cancelled) return;
        if (membersRes.error) {
          setError(membersRes.error);
        } else {
          setMembers(membersRes.members);
        }
        if (isOwner) {
          const invRes = await listCircleInvites(circleId);
          if (cancelled) return;
          if (!invRes.error) {
            setInvites(invRes.invites);
            setNowMs(Date.now());
          }
        } else {
          setInvites([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchMembersAndInvites();
    return () => {
      cancelled = true;
    };
  }, [circleId, demo, isOwner, open]);

  if (!open) return null;

  async function copyLink(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(buildInviteUrl(code));
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2500);
    } catch {
      setError("Could not copy to clipboard — copy the link shown below manually.");
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { invite, error: createErr } = await createCircleInvite({
        circle_id: circleId,
        role: inviteRole,
        invitee_label: inviteLabel,
      });
      if (createErr || !invite) {
        setError(createErr || "Could not create invite link.");
        return;
      }
      setInviteLabel("");
      setLatestInvite(invite);
      setNowMs(Date.now());
      setInvites((prev) => [invite, ...prev]);
      await copyLink(invite.id, invite.invite_code);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setBusy(true);
    setError(null);
    try {
      const { error: revErr } = await revokeCircleInvite(inviteId);
      if (revErr) {
        setError(revErr);
        return;
      }
      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === inviteId ? { ...inv, revoked_at: new Date().toISOString() } : inv
        )
      );
      if (latestInvite?.id === inviteId) setLatestInvite(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(memberId: string, nextRole: InvitableCircleRole) {
    setBusy(true);
    setError(null);
    try {
      const { member, error: updErr } = await updateCircleMemberRole(memberId, nextRole);
      if (updErr || !member) {
        setError(updErr || "Could not update member role.");
        return;
      }
      setMembers((prev) => prev.map((m) => (m.id === memberId ? member : m)));
      await onMembersChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveOrLeave(member: CareCircleMember, isSelf: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { error: delErr } = await removeCircleMember(member.id);
      if (delErr) {
        setError(delErr);
        return;
      }
      if (isSelf) {
        await onLeftCircle();
        onClose();
        return;
      }
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      await onMembersChanged();
    } finally {
      setBusy(false);
    }
  }

  const activeInvites = invites.filter(
    (inv) => !inv.revoked_at && !inv.claimed_at && Date.parse(inv.expires_at) > nowMs
  );

  return (
    <Modal title="Care team" onClose={onClose} className="wide" busy={busy}>
      <p className="intro">
        {demo
          ? `Sample care team for ${patientName}. Sign in and create a private circle to invite real family caregivers with role-based permissions.`
          : `Caregivers who share ${patientName}’s care ledger and shift handoff card.`}
      </p>

      {error && (
        <p className="notice error mb-4" role="alert">
          {error}
        </p>
      )}

      <section className="members-block">
        <div className="members-heading">
          <h3>
            <Users size={16} /> Active caregivers ({members.length})
          </h3>
          {currentUserRole && !demo && (
            <span className="badge active">Your role: {CIRCLE_ROLE_META[currentUserRole].shortLabel}</span>
          )}
        </div>

        {loading && !members.length ? (
          <p className="caption">Loading care team…</p>
        ) : (
          <div className="member-list">
            {members.map((member) => {
              const isSelf = !demo && member.user_id === currentUserId;
              const meta = CIRCLE_ROLE_META[member.role];
              return (
                <div key={member.id} className="member-row">
                  <div className="member-info">
                    <div className="member-name">
                      <strong>{member.display_name || member.email || "Caregiver"}</strong>
                      {isSelf && <span className="badge">You</span>}
                      {!isOwner || member.role === "owner" ? (
                        <span className={`badge ${member.role === "owner" ? "verified" : "active"}`}>
                          {meta.shortLabel}
                        </span>
                      ) : null}
                    </div>
                    <p className="caption">
                      {member.email ? `${member.email} · ` : ""}
                      Joined {formatDate(member.joined_at)}
                      {member.waiver_accepted_at && (
                        <>
                          {" · "}
                          <span className="waiver-pill">
                            <ShieldCheck size={12} /> Waiver accepted
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  {isOwner && member.role !== "owner" && (
                    <div className="member-actions">
                      <select
                        aria-label={`Role for ${member.display_name || member.email}`}
                        value={member.role}
                        disabled={busy}
                        className="role-select"
                        onChange={(e) =>
                          handleRoleChange(member.id, e.target.value as InvitableCircleRole)
                        }
                      >
                        {INVITABLE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {CIRCLE_ROLE_META[r].label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="icon-button danger-icon"
                        title="Remove caregiver from circle"
                        aria-label={`Remove ${member.display_name || member.email}`}
                        disabled={busy}
                        onClick={() => handleRemoveOrLeave(member, false)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )}

                  {!isOwner && isSelf && member.role !== "owner" && (
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={() => handleRemoveOrLeave(member, true)}
                    >
                      <LogOut size={15} /> Leave circle
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {isOwner && (
        <section className="members-block">
          <h3>
            <UserPlus size={16} /> Invite a caregiver
          </h3>
          <p className="caption mb-3">
            Generate a one-time invite link (valid 7 days). Invited caregivers must accept the
            HIPAA Notice &amp; Liability Waiver before joining.
          </p>

          <form onSubmit={handleCreateInvite} className="form">
            <div className="fields">
              <label>
                Caregiver role
                <select
                  value={inviteRole}
                  disabled={busy}
                  onChange={(e) => setInviteRole(e.target.value as InvitableCircleRole)}
                >
                  {INVITABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {CIRCLE_ROLE_META[r].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Label (optional)
                <input
                  value={inviteLabel}
                  disabled={busy}
                  onChange={(e) => setInviteLabel(e.target.value)}
                  placeholder="e.g., Sister, Brother, Aide"
                />
              </label>
            </div>
            <p className="caption">{CIRCLE_ROLE_META[inviteRole].description}</p>
            <button type="submit" className="btn primary" disabled={busy}>
              <Link2 size={16} /> {busy ? "Creating link…" : "Create invite link"}
            </button>
          </form>

          {latestInvite && (
            <div className="notice invite-ready" role="status">
              <div className="invite-ready-head">
                <span className="font-semibold">
                  Invite link ready ({CIRCLE_ROLE_META[latestInvite.role].label})
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => copyLink(latestInvite.id, latestInvite.invite_code)}
                >
                  {copiedId === latestInvite.id ? (
                    <>
                      <Check size={15} /> Copied
                    </>
                  ) : (
                    <>
                      <Copy size={15} /> Copy link
                    </>
                  )}
                </button>
              </div>
              <code className="invite-url">{buildInviteUrl(latestInvite.invite_code)}</code>
            </div>
          )}

          {activeInvites.length > 0 && (
            <div className="pending-invites">
              <p className="consent-heading">Pending invite links ({activeInvites.length})</p>
              {activeInvites.map((inv) => (
                <div key={inv.id} className="invite-row">
                  <div>
                    <div className="member-name">
                      <strong>{inv.invitee_label || "Unlabeled invite"}</strong>
                      <span className="badge active">{CIRCLE_ROLE_META[inv.role].shortLabel}</span>
                    </div>
                    <p className="caption">Expires {formatDate(inv.expires_at)}</p>
                  </div>
                  <div className="member-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => copyLink(inv.id, inv.invite_code)}
                    >
                      {copiedId === inv.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === inv.id ? "Copied" : "Copy"}
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={() => handleRevokeInvite(inv.id)}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {demo && onOpenAuth && (
        <div className="button-row">
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onClose();
              onOpenAuth();
            }}
          >
            Sign in to create a shared circle
          </button>
        </div>
      )}
    </Modal>
  );
}
