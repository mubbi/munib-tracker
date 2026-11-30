/**
 * Ownership transfer rules (pure — no React, no I/O). Mirrors the server
 * contract for `POST|DELETE /circles/:id/ownership-transfer` and
 * `…/accept|decline`:
 *
 * - Only the owner offers or cancels; the target must be an active adult member
 *   (a `user` member who isn't the owner). One pending offer per circle; it
 *   expires 7 days after it was made.
 * - Only the target accepts or declines. On accept the target becomes owner and
 *   the previous owner becomes `parent` (family) / `admin` (group khatm) /
 *   `member` (partner).
 * - `pendingOwnershipTransfer` is sent only to the owner and the target.
 */
import type { CircleRole, CircleType } from "@munib-tracker/shared/circles";
import type { TFunction } from "i18next";

import {
  type CircleDetail,
  type CircleMember,
  circleErrorCode,
  circleErrorStatus,
  OWNERSHIP_TRANSFER_PENDING_CODE,
} from "./api";
import { childNicknames, manageFailureMessage } from "./manage";

export const OWNERSHIP_TRANSFER_DAYS = 7;
const DAY_MS = 86_400_000;

/** The role the previous owner holds after a transfer is accepted. */
export const PREVIOUS_OWNER_ROLE: Record<CircleType, CircleRole> = {
  family: "parent",
  khatm_group: "admin",
  partner: "member",
};

type Facts = Pick<CircleDetail, "type" | "myRole" | "members">;

/** Members the owner may offer ownership to: active adults other than the owner. */
export function transferCandidates(detail: Facts): CircleMember[] {
  if (detail.myRole !== "owner") return [];
  return detail.members.filter((m) => m.memberKind === "user" && !m.isMe && m.role !== "owner");
}

export type OwnershipState =
  | { kind: "none" }
  /** I'm the owner and made an offer (`target` is null if they've since left). */
  | { kind: "offered"; target: CircleMember | null; expiresAt: string; expired: boolean }
  /** I'm the member the offer is for (`from` is the current owner). */
  | { kind: "offeredToMe"; from: CircleMember | null; expiresAt: string; expired: boolean };

/** What the signed-in member sees about ownership in this circle at `nowMs`. */
export function ownershipState(
  detail: Pick<CircleDetail, "myRole" | "myMemberId" | "members" | "pendingOwnershipTransfer">,
  nowMs: number,
): OwnershipState {
  const pending = detail.pendingOwnershipTransfer;
  if (!pending) return { kind: "none" };
  const expiresMs = Date.parse(pending.expiresAt);
  const expired = !Number.isFinite(expiresMs) || expiresMs <= nowMs;
  if (detail.myRole === "owner") {
    const target = detail.members.find((m) => m.memberId === pending.toMemberId) ?? null;
    return { kind: "offered", target, expiresAt: pending.expiresAt, expired };
  }
  if (pending.toMemberId === detail.myMemberId) {
    const from = detail.members.find((m) => m.role === "owner") ?? null;
    return { kind: "offeredToMe", from, expiresAt: pending.expiresAt, expired };
  }
  return { kind: "none" };
}

/**
 * Time left on an offer, for "Expires in 3 days": whole days rounded up, or
 * `soon` when less than a day is left. `null` once it has expired.
 */
export function offerTimeLeft(
  expiresAt: string,
  nowMs: number,
): { kind: "soon" } | { kind: "days"; count: number } | null {
  const left = Date.parse(expiresAt) - nowMs;
  if (!Number.isFinite(left) || left <= 0) return null;
  const days = Math.ceil(left / DAY_MS);
  return days <= 1 ? { kind: "soon" } : { kind: "days", count: days };
}

/** Ownership-transfer error `code`s (docs/CIRCLES.md "Ownership transfer") → copy. */
export const OWNERSHIP_ERROR_KEYS: Readonly<Record<string, string>> = {
  NOT_CIRCLE_OWNER: "circles.ownership.error.notOwner",
  INVALID_TRANSFER_TARGET: "circles.ownership.error.invalidTarget",
  NO_PENDING_TRANSFER: "circles.ownership.error.noPending",
  NOT_TRANSFER_TARGET: "circles.ownership.error.notTarget",
  TRANSFER_EXPIRED: "circles.ownership.error.expired",
  TRANSFER_NOT_PENDING: "circles.ownership.error.notPending",
  [OWNERSHIP_TRANSFER_PENDING_CODE]: "circles.ownership.pendingBlocksLeave",
};

/**
 * i18n key for an ownership-transfer failure, from the body `code`; with
 * `rateLimit`, a 429 is the 10-offers-a-day limit. `undefined` for anything
 * else (the caller's generic handling applies — never the server's English).
 */
export function ownershipErrorKey(
  error: unknown,
  { rateLimit = false }: { rateLimit?: boolean } = {},
): string | undefined {
  const code = circleErrorCode(error);
  const key = code ? OWNERSHIP_ERROR_KEYS[code] : undefined;
  if (key) return key;
  if (rateLimit && circleErrorStatus(error) === 429) return "circles.ownership.error.tooMany";
  return undefined;
}

/**
 * The owner's Leave / Delete was refused because an ownership offer is pending
 * (`OWNERSHIP_TRANSFER_PENDING`): the line that says so, else `undefined` (the
 * dialog keeps its usual failure copy).
 */
export function pendingTransferRefusal(t: TFunction, error: unknown): string | undefined {
  return circleErrorCode(error) === OWNERSHIP_TRANSFER_PENDING_CODE
    ? t("circles.ownership.pendingBlocksLeave")
    : undefined;
}

/** A toast line for a failed ownership action (decline / cancel): code copy, else generic. */
export function ownershipFailureMessage(t: TFunction, error: unknown): string {
  const key = ownershipErrorKey(error, { rateLimit: true });
  return key ? t(key) : manageFailureMessage(t, error);
}

type Copy = { key: string; params: Record<string, string> };

/**
 * What the owner is told before offering ownership to `name`: family names the
 * children whose data the new owner gets (or says there are none yet).
 */
export function transferConsequence(
  type: CircleType,
  members: readonly CircleMember[],
  name: string,
  separator: string,
): Copy {
  if (type !== "family") {
    return { key: `circles.ownership.consequence.${type}`, params: { name } };
  }
  const children = childNicknames(members);
  return children.length === 0
    ? { key: "circles.ownership.consequence.familyNoChildren", params: { name } }
    : {
        key: "circles.ownership.consequence.family",
        params: { name, children: children.join(separator) },
      };
}

/** What the target is accepting (`name` = the current owner, who steps down). */
export function offerConsequence(
  type: CircleType,
  members: readonly CircleMember[],
  name: string,
  separator: string,
): Copy {
  if (type !== "family") {
    return { key: `circles.ownership.offerBody.${type}`, params: { name } };
  }
  const children = childNicknames(members);
  return children.length === 0
    ? { key: "circles.ownership.offerBody.familyNoChildren", params: { name } }
    : {
        key: "circles.ownership.offerBody.family",
        params: { name, children: children.join(separator) },
      };
}
