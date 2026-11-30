import { apiFetch } from "@munib-tracker/api-client";
import {
  isAdminBroadcastInternalScreen,
  isAllowedNotificationExternalUrl,
  NOTIFICATION_OPEN_EXTERNAL_ACTION,
} from "@munib-tracker/shared/admin-broadcasts";

import { apiAuthOptions } from "@/api/auth-options";
import { circleEventHref, parseCircleRouteData } from "@/lib/circles/inbox";
import type { InAppNotification, InAppNotificationKind } from "@/lib/in-app-notifications/storage";
import { toInAppPath } from "@/lib/in-app-path";

export type ServerInAppNotification = {
  id: number;
  kind: string;
  title: string;
  body: string;
  subtitle?: string | null;
  routeData?: Record<string, unknown> | null;
  dedupeKey?: string | null;
  broadcastId?: number | null;
  readAt?: string | null;
  clickedAt?: string | null;
  createdAt: string;
};

function isInAppKind(kind: string): kind is InAppNotificationKind {
  return (
    kind === "reminder" ||
    kind === "achievement" ||
    kind === "system" ||
    kind === "admin_announcement" ||
    kind === "circle"
  );
}

function routeFromRouteData(
  routeData: Record<string, unknown> | null | undefined,
): string | undefined {
  if (!routeData) return undefined;
  const circle = parseCircleRouteData(routeData);
  if (circle) return circleEventHref(circle);
  const href = routeData.href;
  if (typeof href === "string" && href.trim()) return href.trim();
  return undefined;
}

export function mapServerInAppNotification(row: ServerInAppNotification): InAppNotification {
  const kind = isInAppKind(row.kind) ? row.kind : "system";
  return {
    id: `server-${row.id}`,
    serverId: row.id,
    kind,
    title: row.title,
    body: row.body,
    subtitle: row.subtitle ?? null,
    route: routeFromRouteData(row.routeData),
    routeData: row.routeData ?? null,
    broadcastId: row.broadcastId ?? null,
    createdAt: row.createdAt,
    readAt: row.readAt ?? null,
  };
}

export async function fetchInAppNotifications(accessToken: string): Promise<InAppNotification[]> {
  const result = await apiFetch<{ items: ServerInAppNotification[] }>(
    { url: "/notifications/in-app", method: "GET" },
    apiAuthOptions(accessToken),
  );
  return (result.items ?? []).map(mapServerInAppNotification);
}

export async function markServerInAppRead(accessToken: string, serverId: number): Promise<void> {
  await apiFetch(
    { url: `/notifications/in-app/${serverId}/read`, method: "PATCH" },
    apiAuthOptions(accessToken),
  );
}

export async function markAllServerInAppRead(accessToken: string): Promise<void> {
  await apiFetch(
    { url: "/notifications/in-app/mark-all-read", method: "POST" },
    apiAuthOptions(accessToken),
  );
}

export async function engageServerInApp(
  accessToken: string,
  serverId: number,
  action: "open" | "click",
): Promise<void> {
  await apiFetch(
    {
      url: `/notifications/in-app/${serverId}/engage`,
      method: "POST",
      body: JSON.stringify({ action }),
    },
    apiAuthOptions(accessToken),
  );
}

/**
 * The device's current IANA time zone (e.g. `Asia/Karachi`), or `undefined`
 * when the runtime can't tell (old Hermes / Intl without time zone data). Sent
 * with every push-token registration so admin broadcasts can fire at each
 * user's local time; the server stores null for anything it doesn't recognise.
 */
export function deviceTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && zone.trim() ? zone.trim() : undefined;
  } catch {
    return undefined;
  }
}

export async function upsertPushToken(
  accessToken: string,
  input: {
    token: string;
    deviceId?: string;
    platform: "expo" | "web";
    locale?: string;
    clientPlatform?: string;
    /** Defaults to {@link deviceTimeZone}; omitted when unknown. */
    timeZone?: string;
  },
): Promise<void> {
  const timeZone = input.timeZone ?? deviceTimeZone();
  await apiFetch(
    {
      url: "/notifications/push-token",
      method: "PUT",
      body: JSON.stringify(timeZone ? { ...input, timeZone } : input),
    },
    apiAuthOptions(accessToken),
  );
}

/**
 * Sign-out: removes this device's push token(s) from the signed-in account
 * (`DELETE /notifications/push-token`), so the account's broadcasts and circle
 * pushes stop reaching the device. Must run before the session is revoked.
 */
export async function removePushToken(
  accessToken: string,
  input: { deviceId?: string; token?: string },
): Promise<void> {
  await apiFetch(
    {
      url: "/notifications/push-token",
      method: "DELETE",
      body: JSON.stringify(input),
    },
    apiAuthOptions(accessToken),
  );
}

export function resolveInAppOpenTarget(item: InAppNotification): {
  type: "route" | "external" | "none";
  value?: string;
} {
  const data = item.routeData;
  if (data && data.action === NOTIFICATION_OPEN_EXTERNAL_ACTION) {
    const url = typeof data.externalUrl === "string" ? data.externalUrl.trim() : "";
    if (url && isAllowedNotificationExternalUrl(url)) {
      return { type: "external", value: url };
    }
    return { type: "none" };
  }
  // Server inbox rows carry `route` / `routeData.href`: same in-app path check as
  // push / local notification taps (`openNotificationRoute`) — an absolute,
  // protocol-relative or `javascript:` value never reaches `router.push`.
  // Admin broadcasts may only open the allowlisted screens the console offers,
  // whatever ended up stored in the row.
  const broadcast = isBroadcastItem(item);
  const allowed = (path: string | null): path is string =>
    path !== null && (!broadcast || isAdminBroadcastInternalScreen(path));
  if (item.route) {
    const route = toInAppPath(item.route);
    return allowed(route) ? { type: "route", value: route } : { type: "none" };
  }
  const href = data && typeof data.href === "string" ? toInAppPath(data.href) : null;
  if (allowed(href)) return { type: "route", value: href };
  return { type: "none" };
}

/** True for an inbox row that came from an admin broadcast (kind or broadcast id). */
function isBroadcastItem(item: InAppNotification): boolean {
  return (
    item.kind === "admin_announcement" ||
    item.broadcastId != null ||
    typeof item.routeData?.broadcastId === "number"
  );
}
