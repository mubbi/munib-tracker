/**
 * Circle events in the in-app inbox and OS push (NF-3.16–3.18, D33).
 *
 * The server writes inbox rows with `kind: "circle"` and
 * `routeData = { type: "circle", event, circleId, khatmId? }` plus English
 * fallback copy. The app localizes by `routeData.event` and routes by the same
 * data, so an inbox tap and a push tap land on the same screen. Copy is fixed and
 * content-free: no names, no intentions, no salah status.
 *
 * D40 adds `family_digest`: the weekly parent digest, whose row also carries the
 * aggregate counts (`prayed`, `possible` — never names) and opens `/family`.
 */

import { CIRCLE_TYPES, type CircleRole, type CircleType } from "@munib-tracker/shared/circles";
import {
  CIRCLE_MEMBERSHIP_EVENT_TYPES,
  type CircleMembershipEventType,
  circleMembershipEventHref,
  familyDigestHref,
  isCircleMembershipEvent,
  circleEventHref as sharedCircleEventHref,
} from "@munib-tracker/shared/circles/push";
import type { SymbolViewProps } from "expo-symbols";
import type { TFunction } from "i18next";

/**
 * Membership events (removal, role change, ownership offer / change) — sent to
 * the affected member only, as `kind: "circle"` rows with `routeData.event` set
 * (names, href rule and English copy: `@munib-tracker/shared/circles/push`).
 * `circle_ownership_changed` also reaches a successor who never saw an offer
 * (the owner left and the circle was handed over), so its copy assumes nothing.
 */
export { isCircleMembershipEvent };
export type CircleMembershipEvent = CircleMembershipEventType;

export const CIRCLE_EVENTS = [
  "khatm_part_done",
  "khatm_completed",
  "dua_received",
  "family_digest",
  ...CIRCLE_MEMBERSHIP_EVENT_TYPES,
] as const;
export type CircleEvent = (typeof CIRCLE_EVENTS)[number];

/** Inbox glyphs for the membership events (other circle rows use the circle glyph). */
export const CIRCLE_MEMBERSHIP_ICONS: Record<CircleMembershipEvent, SymbolViewProps["name"]> = {
  circle_removed: {
    ios: "person.crop.circle.badge.minus",
    android: "person_remove",
    web: "person_remove",
  },
  circle_role_changed: {
    ios: "person.badge.key.fill",
    android: "manage_accounts",
    web: "manage_accounts",
  },
  circle_ownership_offer: { ios: "key.fill", android: "key", web: "key" },
  circle_ownership_changed: {
    ios: "crown.fill",
    android: "workspace_premium",
    web: "workspace_premium",
  },
};

/**
 * `/circles/open?circleId=…` — resolves the circle's own screen by its type.
 * Used when a membership event arrives without `circleType` (push `data`
 * carries ids and the route only).
 */
export function circleOpenHref(circleId: string): string {
  return `/circles/open?circleId=${encodeURIComponent(circleId)}`;
}

export type CircleRouteData = {
  type: "circle";
  event: CircleEvent;
  circleId: string;
  khatmId?: string;
  /**
   * Membership events: the circle's type. Inbox rows always carry it; push data
   * may (newer servers) — without it a tap resolves the screen via `/circles/open`.
   */
  circleType?: CircleType;
  /** Membership events, inbox rows only: the circle's name as stored when sent. */
  circleName?: string;
  /** `circle_role_changed`, inbox rows only: the new role. */
  role?: CircleRole;
  /** `family_digest` only: aggregate counts for the week (absent on push data). */
  prayed?: number;
  possible?: number;
};

function isCircleType(value: unknown): value is CircleType {
  return typeof value === "string" && (CIRCLE_TYPES as readonly string[]).includes(value);
}

/** Roles a member can be changed to (never `child`). */
function isCircleRole(value: unknown): value is CircleRole {
  return value === "owner" || value === "admin" || value === "parent" || value === "member";
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function isCircleEvent(value: unknown): value is CircleEvent {
  return typeof value === "string" && (CIRCLE_EVENTS as readonly string[]).includes(value);
}

/** Narrow an untrusted `routeData` / push `data` object to a circle event. */
export function parseCircleRouteData(data: unknown): CircleRouteData | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.circleId !== "string" || !record.circleId) return null;
  if (record.type !== "circle" || !isCircleEvent(record.event)) return null;
  // User-written: only a non-blank name, and only on the membership events.
  const circleName =
    isCircleMembershipEvent(record.event) && typeof record.circleName === "string"
      ? record.circleName.trim()
      : "";
  return {
    type: "circle",
    event: record.event,
    circleId: record.circleId,
    ...(typeof record.khatmId === "string" && record.khatmId ? { khatmId: record.khatmId } : {}),
    ...(isCircleType(record.circleType) ? { circleType: record.circleType } : {}),
    ...(circleName ? { circleName } : {}),
    ...(record.event === "circle_role_changed" && isCircleRole(record.role)
      ? { role: record.role }
      : {}),
    ...(record.event === "family_digest" &&
    count(record.prayed) !== undefined &&
    count(record.possible) !== undefined
      ? { prayed: count(record.prayed), possible: count(record.possible) }
      : {}),
  };
}

/** Where a circle event opens (khatm → that khatm; dua → the partner circle; digest → family). */
export function circleEventHref(data: CircleRouteData): string {
  // One routing source with the server (`@munib-tracker/shared/circles/push`).
  if (data.event === "family_digest") return familyDigestHref(data.circleId);
  if (isCircleMembershipEvent(data.event)) {
    // Removed → the circles list; others → the circle's screen (by type, else resolved).
    if (data.event === "circle_removed" || data.circleType) {
      return circleMembershipEventHref(data.event, data.circleId, data.circleType ?? "family");
    }
    return circleOpenHref(data.circleId);
  }
  return sharedCircleEventHref({
    type: data.event,
    circleId: data.circleId,
    khatmId: data.khatmId,
  });
}

/**
 * The i18n key + params of a membership event's in-app body: named with the
 * circle (and the new role) when the row carries them, else the neutral body
 * (`circles.inbox.<event>.body`, also the source of the lock-screen push copy,
 * which never names anything). There is no owner name in `routeData`, so the
 * offer names the circle only.
 */
export function membershipBodyCopy(
  data: Pick<CircleRouteData, "event" | "circleName" | "role">,
  t: TFunction,
): { key: string; params: Record<string, string> } {
  const neutral = { key: `circles.inbox.${data.event}.body`, params: {} };
  if (!isCircleMembershipEvent(data.event) || !data.circleName) return neutral;
  const circle = data.circleName;
  if (data.event === "circle_role_changed") {
    return data.role
      ? {
          key: "circles.inbox.circle_role_changed.bodyNamedRole",
          params: { circle, role: t(`circles.manage.roles.${data.role}`) },
        }
      : { key: "circles.inbox.circle_role_changed.bodyNamed", params: { circle } };
  }
  return { key: `circles.inbox.${data.event}.bodyNamed`, params: { circle } };
}

/**
 * Localized title/body for a circle event. The digest fills in its aggregate
 * counts (without them — a malformed row — the caller keeps the server's copy);
 * membership events name the circle / role in the in-app inbox when known.
 */
export function circleEventCopy(
  event: CircleEvent,
  t: TFunction,
  extras: Pick<CircleRouteData, "prayed" | "possible" | "circleName" | "role"> = {},
): { title: string; body: string } {
  if (isCircleMembershipEvent(event)) {
    const body = membershipBodyCopy({ event, circleName: extras.circleName, role: extras.role }, t);
    return { title: t(`circles.inbox.${event}.title`), body: t(body.key, body.params) };
  }
  return {
    title: t(`circles.inbox.${event}.title`),
    body: t(`circles.inbox.${event}.body`, {
      ...(extras.prayed === undefined ? {} : { prayed: extras.prayed }),
      ...(extras.possible === undefined ? {} : { possible: extras.possible }),
    }),
  };
}

/**
 * Localize an inbox row when it is a circle event (else return it unchanged).
 * Keeps the server's English copy only if routeData is malformed.
 */
export function localizeCircleInboxItem<T extends { title: string; body: string }>(
  item: T & { kind?: string; routeData?: Record<string, unknown> | null },
  t: TFunction,
): T {
  if (item.kind !== "circle") return item;
  const data = parseCircleRouteData(item.routeData);
  if (!data) return item;
  if (data.event === "family_digest" && data.prayed === undefined) return item;
  return {
    ...item,
    ...circleEventCopy(data.event, t, data),
  };
}
