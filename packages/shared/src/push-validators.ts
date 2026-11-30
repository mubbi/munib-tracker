/**
 * Push target validators — the single source of truth for every sender: the
 * API (registration), the admin console (broadcasts) and
 * `@munib-tracker/surface-push-delivery` (which re-exports them).
 *
 * Self-contained on purpose (no relative imports): the API type-checks
 * workspace sources with `nodenext`, which requires file extensions on
 * relative imports that the app's Metro bundler does not resolve.
 */

export type WebPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

/**
 * Expo push token (`ExponentPushToken[…]` / `ExpoPushToken[…]`). The bracketed id
 * is restricted to the characters Expo issues, so junk such as
 * `ExponentPushToken[a]b]` is rejected. Single source of truth:
 * `@munib-tracker/surface-push-delivery` re-exports this function.
 */
export function isValidExpoPushToken(token: unknown): boolean {
  if (typeof token !== "string") return false;
  return /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(token.trim());
}

/**
 * Push services a browser `PushSubscription.endpoint` can legitimately point at
 * (Chrome / Edge-on-Android / Opera / Samsung → FCM, Firefox → Mozilla autopush,
 * Safari → Apple, Edge on Windows → WNS). Senders POST to the stored endpoint,
 * so accepting any `https://` URL would let whoever wrote a `push_tokens` row
 * make the server request a host of their choosing (SSRF into internal /
 * metadata services). Exact hosts, or a `.suffix` for subdomains.
 *
 * Single source of truth for every sender (admin broadcasts, API registration,
 * and `@munib-tracker/surface-push-delivery`, which re-exports it).
 */
export const WEB_PUSH_SERVICE_HOSTS: readonly string[] = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  ".push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
];

/** Longest endpoint URL accepted (real push-service URLs are well under 1 KB). */
export const WEB_PUSH_ENDPOINT_MAX_LENGTH = 2048;

/** True for an `https:` endpoint on a known push service (default port, no credentials). */
export function isAllowedWebPushEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string" || endpoint.length > WEB_PUSH_ENDPOINT_MAX_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return WEB_PUSH_SERVICE_HOSTS.some((allowed) =>
    allowed.startsWith(".")
      ? host.endsWith(allowed) && host.length > allowed.length
      : host === allowed,
  );
}

/**
 * Well-formed browser push subscription (non-empty `p256dh` / `auth` keys) whose
 * endpoint is on an allowlisted push service ({@link isAllowedWebPushEndpoint}).
 */
export function isValidWebPushSubscription(value: unknown): value is WebPushSubscription {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (!isAllowedWebPushEndpoint(v.endpoint)) return false;
  const keys = v.keys;
  if (!keys || typeof keys !== "object") return false;
  const k = keys as Record<string, unknown>;
  return (
    typeof k.p256dh === "string" &&
    k.p256dh.length > 0 &&
    typeof k.auth === "string" &&
    k.auth.length > 0
  );
}
