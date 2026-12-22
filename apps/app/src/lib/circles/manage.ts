/**
 * "Manage circle" rules (rename, member roles, remove, invites, group khatm
 * delete) — pure, no React, no I/O. Every rule mirrors a server check in
 * `apps/api/src/circles` so the screen never offers an action the server
 * would reject for this role / circle type:
 *
 * | Action          | Server check                                                                                       |
 * | --------------- | -------------------------------------------------------------------------------------------------- |
 * | Rename          | `CirclesService.update` → `requireManager` (`MANAGER_ROLES`); `UpdateCircleDto.name` ≤ 60, trimmed |
 * | Change role     | `CirclesService.updateMemberRole`: owner only; adult (`user`) non-owner targets; per-type roles     |
 * | Remove member   | `CirclesService.removeMember`: managers; never the owner, a child profile or yourself. Owner only |
 * |                 | for a family parent (D34), anyone in a partner circle, and a khatm admin (owner decision          |
 * |                 | 2026-11-30; the server returns the same 403 shape as the family-parent rule)                       |
 * | Promote parent  | Owner only; the confirmation names the children whose Salah they'll see and needs their typed name |
 * | Invites         | `listInvites` (managers see every live invite) / `revokeInvite` (creator or manager)                |
 * | Delete khatm    | `GroupKhatmService.remove` → `requireKhatmManager` (owner / admin)                                 |
 * | Public / private| `CirclesService.update`: khatm groups only; changing `visibility` is owner-only (403), and going  |
 * |                 | public needs a linked account (D90). `joinMode`: any manager                                       |
 * | Join requests   | `CirclePublicService.listRequests` / `decide` → `requireManager` (khatm owner / admin, D90)        |
 *
 * Child sessions can't reach any of these (`requireUserActor`); the manage
 * screen is an account / guest-session screen only.
 */
import {
  CIRCLE_LIMITS,
  type CircleRole,
  type CircleType,
  MANAGER_ROLES,
} from "@munib-tracker/shared/circles";

import type { TFunction } from "i18next";

import { isNetworkFailure, isServerFailure, requestFailureMessage } from "@/lib/request-error";

import { type CircleMember, circleErrorStatus } from "./api";

/** Roles `PATCH /circles/:id/members/:memberId` accepts per circle type (`updateMemberRole` `allowed`). */
export const ASSIGNABLE_ROLES: Record<CircleType, readonly AssignableRole[]> = {
  family: ["parent", "member"],
  // Partner circles are flat: "member" is the only role, so there is nothing to change.
  partner: ["member"],
  khatm_group: ["admin", "member"],
};

export type AssignableRole = Extract<CircleRole, "admin" | "parent" | "member">;

export type ManageCapabilities = {
  /** Show the "Manage circle" entry / screen at all. */
  canManage: boolean;
  canRename: boolean;
  /** Owner only, and only where the type has more than one role. */
  canChangeRoles: boolean;
  canRemoveMembers: boolean;
  /** Managers list every live invite and may revoke any of them. */
  canManageInvites: boolean;
  /** Group khatm circles: owner / admin. */
  canDeleteKhatms: boolean;
  /** Owner only (`POST …/ownership-transfer`). */
  canTransferOwnership: boolean;
  /** D90: list the group publicly or make it private — khatm group owner only. */
  canSetVisibility: boolean;
  /** D90: instant join vs ask to join — any khatm group manager. */
  canSetJoinMode: boolean;
  /** D90: accept / decline "Ask to join" requests — any khatm group manager. */
  canReviewJoinRequests: boolean;
};

const NONE: ManageCapabilities = {
  canManage: false,
  canRename: false,
  canChangeRoles: false,
  canRemoveMembers: false,
  canManageInvites: false,
  canDeleteKhatms: false,
  canTransferOwnership: false,
  canSetVisibility: false,
  canSetJoinMode: false,
  canReviewJoinRequests: false,
};

/** What `myRole` may manage in a circle of `type` (server: `MANAGER_ROLES` + owner-only roles). */
export function manageCapabilities(type: CircleType, myRole: CircleRole): ManageCapabilities {
  if (!MANAGER_ROLES[type].includes(myRole)) return NONE;
  return {
    canManage: true,
    canRename: true,
    canChangeRoles: myRole === "owner" && ASSIGNABLE_ROLES[type].length > 1,
    // Partner circles: only the owner removes anyone (owner decision 2026-11-30).
    canRemoveMembers: type !== "partner" || myRole === "owner",
    canManageInvites: true,
    canDeleteKhatms: type === "khatm_group",
    canTransferOwnership: myRole === "owner",
    canSetVisibility: type === "khatm_group" && myRole === "owner",
    canSetJoinMode: type === "khatm_group",
    canReviewJoinRequests: type === "khatm_group",
  };
}

/** Why a member row offers fewer (or no) actions — shown as a short note under the name. */
export type MemberNote =
  /** You: removing yourself is "Leave" on the circle screen (`removeMember` → 400). */
  | "self"
  /** The owner can't be removed or re-roled (`removeMember` → 403, `updateMemberRole` → 400). */
  | "owner"
  /** Child profiles are deleted from the child's own profile (`removeMember` → 400). */
  | "child"
  /** Only the owner may remove a parent (D34, `removeMember` → 403). */
  | "ownerOnlyParent"
  /** Partner circles: only the owner removes members (`removeMember` → 403). */
  | "ownerOnlyPartner"
  /** Group khatm: only the owner removes or re-roles an admin (`removeMember` → 403). */
  | "ownerOnlyAdmin";

/** Why a non-owner manager can't remove `targetRole` here, or `null` when they can. */
function ownerOnlyRemoval(
  type: CircleType,
  myRole: CircleRole,
  targetRole: CircleRole,
): MemberNote | null {
  if (myRole === "owner") return null;
  if (type === "family" && isParentRole(targetRole)) return "ownerOnlyParent";
  if (type === "partner") return "ownerOnlyPartner";
  if (type === "khatm_group" && targetRole === "admin") return "ownerOnlyAdmin";
  return null;
}

export type MemberManagement = {
  /** Roles this member can be switched to (never their current one). */
  roleTargets: AssignableRole[];
  canRemove: boolean;
  note: MemberNote | null;
};

type MemberFacts = Pick<CircleMember, "memberKind" | "role" | "isMe">;

const isParentRole = (role: CircleRole) => role === "owner" || role === "parent";

/** Per-member actions for the manager viewing the list. */
export function memberManagement(
  type: CircleType,
  myRole: CircleRole,
  target: MemberFacts,
): MemberManagement {
  const caps = manageCapabilities(type, myRole);
  const none = (note: MemberNote | null): MemberManagement => ({
    roleTargets: [],
    canRemove: false,
    note,
  });
  if (!caps.canManage) return none(null);
  // The owner first: a family owner's way out is "Delete family", not "Leave".
  if (target.role === "owner") return none("owner");
  if (target.isMe) return none("self");
  if (target.memberKind !== "user") return none("child");

  // Role changes are owner-only for everyone (incl. a khatm admin's role).
  const roleTargets = caps.canChangeRoles
    ? ASSIGNABLE_ROLES[type].filter((role) => role !== target.role)
    : [];
  const ownerOnly = ownerOnlyRemoval(type, myRole, target.role);
  return { roleTargets, canRemove: ownerOnly == null, note: ownerOnly };
}

/**
 * i18n key (under `circles.manage.members.confirm`) for what a role change
 * means — demoting a family parent passes the children they added to another
 * parent with consent pending (D34, `transferChildrenConsentedBy`). Promoting
 * to family parent uses `parentPromotionConsequence` (it names the children).
 */
export function roleChangeConsequenceKey(type: CircleType, to: AssignableRole): string {
  return `circles.manage.members.confirm.role.${type}.${to}`;
}

/** True for the change that grants access to the children's data: family → parent. */
export function needsTypedConfirmation(type: CircleType, to: AssignableRole): boolean {
  return type === "family" && to === "parent";
}

/**
 * Nicknames of the family's child profiles (parents see every child's Salah —
 * `canReadSignals`), in circle order. Managers of a family are parents, who get
 * the full child summary; a nickname-only summary works too.
 */
export function childNicknames(members: readonly CircleMember[]): string[] {
  return members
    .filter((m) => m.memberKind === "child")
    .map((m) => (m.child?.nickname ?? m.displayName ?? "").trim())
    .filter(Boolean);
}

/**
 * What promoting someone to family parent concretely means: the children
 * whose Salah they will see (all of them, up to `familyMaxChildren`), or the
 * no-children variant. `separator` is the locale's list separator.
 */
export function parentPromotionConsequence(
  members: readonly CircleMember[],
  separator: string,
): { key: string; params: { children?: string } } {
  const names = childNicknames(members);
  if (names.length === 0) {
    return { key: "circles.manage.members.confirm.role.family.parentNoChildren", params: {} };
  }
  return {
    key: "circles.manage.members.confirm.role.family.parent",
    params: { children: names.join(separator) },
  };
}

/**
 * The word typed to confirm a promotion: the member's display name (trimmed),
 * or `fallback` (a fixed word the dialog shows) when they have none.
 */
export function typedConfirmationWord(
  member: Pick<CircleMember, "displayName">,
  fallback: string,
): { word: string; isName: boolean } {
  const name = member.displayName?.trim() ?? "";
  return name ? { word: name, isName: true } : { word: fallback, isName: false };
}

/** i18n key (under `circles.manage.members.confirm`) for what removing this member means. */
export function removeConsequenceKey(type: CircleType, targetRole: CircleRole): string {
  if (type === "family" && isParentRole(targetRole)) {
    return "circles.manage.members.confirm.remove.familyParent";
  }
  return `circles.manage.members.confirm.remove.${type}`;
}

// ---------------------------------------------------------------------------
// Rename
// ---------------------------------------------------------------------------

/** Same clean-up the server's `@CleanText()` applies: control characters → space, trimmed. */
export function normalizeCircleName(raw: string): string {
  return raw.replace(/\p{Cc}+/gu, " ").trim();
}

export type CircleNameIssue = "empty" | "tooLong";

/** `UpdateCircleDto.name`: `@IsNotEmpty()` + `@MaxLength(CIRCLE_LIMITS.nameMaxLength)` after clean-up. */
export function circleNameIssue(raw: string): CircleNameIssue | null {
  const name = normalizeCircleName(raw);
  if (!name) return "empty";
  if ([...name].length > CIRCLE_LIMITS.nameMaxLength) return "tooLong";
  return null;
}

/** Save is only worth sending when the cleaned-up name differs from the current one. */
export function circleNameChanged(raw: string, current: string): boolean {
  return normalizeCircleName(raw) !== current;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Why a manage action failed:
 * - `offline` / `server` — the shared needs-internet / server copy;
 * - `forbidden` (403) — your role changed meanwhile (e.g. you were demoted);
 * - `notFound` (404) — the member / invite / khatm (or the circle) is gone;
 * - `rejected` (400) — the server refused the change for this circle;
 * - `unknown` — anything else.
 */
export type ManageErrorKind =
  "offline" | "server" | "forbidden" | "notFound" | "rejected" | "unknown";

export function classifyManageError(error: unknown): ManageErrorKind {
  if (isNetworkFailure(error)) return "offline";
  if (isServerFailure(error)) return "server";
  const status = circleErrorStatus(error);
  if (status === 403) return "forbidden";
  if (status === 404 || status === 410) return "notFound";
  if (status === 400 || status === 409 || status === 422) return "rejected";
  return "unknown";
}

/** i18n key for a 4xx / unknown failure (offline / server use the shared `uiFeedback.*` copy). */
export function manageErrorKey(kind: Exclude<ManageErrorKind, "offline" | "server">): string {
  return `circles.manage.error.${kind}`;
}

/** One calm sentence for a failed manage action outside a dialog (toast). */
export function manageFailureMessage(t: TFunction, error: unknown): string {
  const kind = classifyManageError(error);
  if (kind === "offline" || kind === "server") return requestFailureMessage(t, error);
  return t(manageErrorKey(kind));
}

/** After these the lists are stale (someone else changed the circle) and are re-read. */
export function manageErrorNeedsRefresh(kind: ManageErrorKind): boolean {
  return kind === "forbidden" || kind === "notFound" || kind === "rejected";
}
