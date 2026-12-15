import type { CircleRole, InvitableCircleRole } from "./types";

export interface CircleRoleMeta {
  value: CircleRole;
  label: string;
  shortLabel: string;
  description: string;
}

export const CIRCLE_ROLE_META: Record<CircleRole, CircleRoleMeta> = {
  owner: {
    value: "owner",
    label: "Owner",
    shortLabel: "Owner",
    description:
      "Full control: manages members, invites, and roles, verifies clinical records, and refreshes handoff cards.",
  },
  primary_caregiver: {
    value: "primary_caregiver",
    label: "Primary caregiver",
    shortLabel: "Primary",
    description:
      "Can add sources, verify clinical orders, override verified locks, and refresh the handoff card.",
  },
  contributor: {
    value: "contributor",
    label: "Family contributor",
    shortLabel: "Contributor",
    description:
      "Can log care updates and messages, but cannot verify records or overwrite caregiver-verified orders.",
  },
  viewer: {
    value: "viewer",
    label: "Read-only viewer",
    shortLabel: "Viewer",
    description:
      "Can read the care ledger, inspect quotes, and print the Shift Handoff & ER card without making changes.",
  },
};

export const INVITABLE_ROLES: InvitableCircleRole[] = [
  "primary_caregiver",
  "contributor",
  "viewer",
];

export function canWriteToCircle(role?: CircleRole): boolean {
  return role === "owner" || role === "primary_caregiver" || role === "contributor";
}

export function canVerifyRecords(role?: CircleRole): boolean {
  return role === "owner" || role === "primary_caregiver";
}

export function canManageMembers(role?: CircleRole): boolean {
  return role === "owner";
}
