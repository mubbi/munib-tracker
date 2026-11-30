import { sendNotification, setVapidDetails } from "web-push";

import { PUSH_REQUEST_TIMEOUT_MS } from "./constants.js";
import type { SurfaceSender, SurfaceSendOptions, SurfaceSendResult } from "./types.js";

export type WebPushSubscription = {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
};

export type WebPushSenderConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
  ttlSeconds?: number;
  /** Per-request deadline (default {@link PUSH_REQUEST_TIMEOUT_MS}). */
  timeoutMs?: number;
};

/** Rejection raised when a push request misses its deadline. */
export class PushRequestTimeoutError extends Error {
  constructor(message = "Web Push request timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

/**
 * Bound a provider call by a total deadline. `web-push`'s own `timeout` is a
 * socket *idle* timeout only (a slow trickle never trips it), so the race is
 * what guarantees the job lease is never outlived.
 */
export function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PushRequestTimeoutError()), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/** `web-push` request options shared by the silent and visible senders. */
export function webPushRequestOptions(
  ttlSeconds: number,
  urgency: "high" | "normal",
  timeoutMs: number,
): { TTL: number; urgency: "high" | "normal"; timeout: number } {
  return { TTL: ttlSeconds, urgency, timeout: timeoutMs };
}

/** Structural check only: an `https://` endpoint string plus non-empty keys. */
function hasWebPushShape(value: unknown): value is WebPushSubscription {
  if (!value || typeof value !== "object") return false;
  const sub = value as WebPushSubscription;
  return (
    typeof sub.endpoint === "string" &&
    sub.endpoint.startsWith("https://") &&
    typeof sub.keys?.p256dh === "string" &&
    sub.keys.p256dh.length > 0 &&
    typeof sub.keys?.auth === "string" &&
    sub.keys.auth.length > 0
  );
}

/** Well-formed subscription whose endpoint is on a known push service (see allowlist). */
export function isValidWebPushSubscription(value: unknown): value is WebPushSubscription {
  return hasWebPushShape(value) && isAllowedWebPushEndpoint(value.endpoint);
}

/**
 * Push services a browser `PushSubscription.endpoint` can legitimately point at
 * (Chrome / Edge-on-Android / Opera / Samsung → FCM, Firefox → Mozilla autopush,
 * Safari → Apple, Edge on Windows → WNS). Senders POST to the stored endpoint,
 * so an arbitrary `https://` URL would let any client that can register a
 * subscription make the server request hosts of its choosing (SSRF into
 * internal / metadata services). Exact hosts, or a `.suffix` for subdomains.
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

/** True for an `https:` endpoint on a known push service (default port, no credentials). */
export function isAllowedWebPushEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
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

export function createWebPushSender(config: WebPushSenderConfig): SurfaceSender {
  setVapidDetails(config.subject, config.publicKey, config.privateKey);
  const ttl = config.ttlSeconds ?? 86_400;
  const timeoutMs = config.timeoutMs ?? PUSH_REQUEST_TIMEOUT_MS;

  return {
    channel: "web_push",
    async send(
      target: string,
      payloadJson: string,
      options?: SurfaceSendOptions,
    ): Promise<SurfaceSendResult> {
      const parsed = parseWebPushTarget(target);
      if (!parsed.ok) return parsed;
      const { subscription } = parsed;

      try {
        await withDeadline(
          sendNotification(
            { endpoint: subscription.endpoint, keys: subscription.keys },
            payloadJson,
            // Phase boundaries are time-critical; "normal" lets mobile push
            // services defer delivery under battery saver.
            webPushRequestOptions(
              options?.ttlSeconds != null ? Math.min(ttl, options.ttlSeconds) : ttl,
              "high",
              timeoutMs,
            ),
          ),
          timeoutMs,
        );
        return { ok: true };
      } catch (err) {
        return webPushFailure(err);
      }
    },
  };
}

/** Parse + validate a stored subscription target, or the failure to report. */
export function parseWebPushTarget(
  target: string,
): { ok: true; subscription: WebPushSubscription } | Extract<SurfaceSendResult, { ok: false }> {
  let subscription: WebPushSubscription;
  try {
    subscription = JSON.parse(target) as WebPushSubscription;
  } catch {
    return {
      ok: false,
      reason: "Malformed Web Push subscription",
      retryable: false,
      invalidateToken: true,
    };
  }
  if (!hasWebPushShape(subscription)) {
    return {
      ok: false,
      reason: "Invalid Web Push subscription",
      retryable: false,
      invalidateToken: true,
    };
  }
  // Enforced at send time (not only at registration) so rows stored before the
  // allowlist, or written by another surface, are never POSTed to (SSRF).
  if (!isAllowedWebPushEndpoint(subscription.endpoint)) {
    return {
      ok: false,
      reason: "Web Push endpoint is not a known push service",
      retryable: false,
      invalidateToken: true,
    };
  }
  return { ok: true, subscription };
}

/**
 * Transport failure with no HTTP status: our deadline, the socket idle
 * timeout, or a Node system error (`ECONNRESET`, `ETIMEDOUT`, ...). Retryable;
 * the attempt cap bounds it.
 */
function isTransportFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  if (/timeout/i.test(err.message)) return true;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && /^E[A-Z_]+$/.test(code);
}

/** `web-push` error → result: 404/410 invalidate, 429/5xx/transport retryable. */
export function webPushFailure(err: unknown): SurfaceSendResult {
  const status =
    err && typeof err === "object" && "statusCode" in err
      ? Number((err as { statusCode: number }).statusCode)
      : undefined;
  if (status === 404 || status === 410) {
    return {
      ok: false,
      status,
      reason: `Subscription gone (${status})`,
      retryable: false,
      invalidateToken: true,
    };
  }
  if (status === 429 || (status != null && status >= 500)) {
    return {
      ok: false,
      status,
      reason: `Transient Web Push failure (${status})`,
      retryable: true,
      invalidateToken: false,
    };
  }
  if (status == null && isTransportFailure(err)) {
    return {
      ok: false,
      status,
      reason: err instanceof PushRequestTimeoutError ? err.message : "Web Push network error",
      retryable: true,
      invalidateToken: false,
    };
  }
  return {
    ok: false,
    status,
    reason: err instanceof Error ? err.message : "Web Push send failed",
    retryable: false,
    invalidateToken: false,
  };
}
