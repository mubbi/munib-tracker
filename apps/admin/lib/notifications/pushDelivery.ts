/**
 * Push delivery for admin broadcasts — Expo (mobile) and Web Push (PWA).
 *
 * Every provider request has a timeout, and a batch can be given an overall
 * deadline, so one stalled request can never outlive the route's function limit.
 * A timed-out request counts as failed and is NOT retried: the provider may
 * already have accepted it, and the batch's cursor claim (broadcastCompletion)
 * guarantees a batch is never re-pushed — at most once beats twice for a
 * lock-screen alert.
 */
import "server-only";
import {
  chunkArray,
  EXPO_PUSH_CHUNK_SIZE,
  IN_APP_PUSH_DATA_KEYS,
  isValidExpoPushToken,
  isValidWebPushSubscription,
  mapWithConcurrency,
  OFFICIAL_SUPPORT_EMAIL,
  PUSH_NOTIFICATION_CHANNEL_IDS,
  WEB_PUSH_CONCURRENCY,
  type WebPushSubscription,
} from "@munib-tracker/shared";
import { sendNotification, setVapidDetails } from "web-push";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** Per-request ceiling for one Expo chunk or one Web Push send. */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;
/** Don't start a request with less than this left before the batch deadline. */
const MIN_REQUEST_BUDGET_MS = 1_000;

export type PushTargetRow = {
  userId: string;
  token: string;
  platform: string;
};

export type ExpoPushTicket = {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
};

export type PushDeliveryStats = {
  expoSent: number;
  webSent: number;
  /** Includes {@link PushDeliveryStats.timedOut}. */
  failed: number;
  /** Requests aborted by the per-request timeout or skipped at the batch deadline. */
  timedOut: number;
  /** Tokens the provider reported as permanently gone — callers should delete them. */
  invalidTokens: string[];
  /**
   * Expo tickets of accepted sends, keyed by token. Recording them on
   * `push_tokens.expoTicketId` lets the API's receipt check (circle-push
   * `checkReceipts`) prune tokens Expo later reports DeviceNotRegistered.
   */
  expoTickets: { token: string; ticketId: string }[];
};

export type PushDeliveryOptions = {
  /** Epoch ms after which no new provider request starts (remaining sends count as timed out). */
  deadlineAt?: number;
  requestTimeoutMs?: number;
  now?: () => number;
};

type WebPushOutcome = "sent" | "gone" | "failed" | "timeout";

export type { WebPushSubscription };

function getVapidPublicKey(): string | null {
  const key = process.env.VAPID_PUBLIC_KEY;
  return typeof key === "string" && key.trim() !== "" ? key.trim() : null;
}

function getVapidPrivateKey(): string | null {
  const key = process.env.VAPID_PRIVATE_KEY;
  return typeof key === "string" && key.trim() !== "" ? key.trim() : null;
}

/** `VAPID_SUBJECT` (`mailto:` / `https:`) when set, else `mailto:` the official support email — same as apps/api. */
export function resolveVapidSubject(raw: string | undefined = process.env.VAPID_SUBJECT): string {
  const subject = raw?.trim();
  return subject ? subject : `mailto:${OFFICIAL_SUPPORT_EMAIL}`;
}

function isWebPushConfigured(): boolean {
  return !!getVapidPublicKey() && !!getVapidPrivateKey();
}

export class PushTimeoutError extends Error {
  constructor() {
    super("Push provider request timed out");
    this.name = "PushTimeoutError";
  }
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError" || err instanceof PushTimeoutError)
  );
}

async function sendExpoChunk(
  messages: Record<string, unknown>[],
  timeoutMs: number,
): Promise<ExpoPushTicket[]> {
  if (messages.length === 0) return [];
  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    // Status only — the response body can echo tokens back.
    throw new Error(`Expo push failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { data?: ExpoPushTicket[] };
  return data.data ?? [];
}

export type BroadcastPushPayload = {
  title: string;
  body: string;
  subtitle?: string;
  routeData?: Record<string, unknown>;
  collapseId: string;
  inAppIdsByUserId?: ReadonlyMap<string, number>;
};

function buildExpoMessage(
  to: string,
  payload: BroadcastPushPayload,
  inAppId?: number,
): Record<string, unknown> {
  const data: Record<string, unknown> = {
    ...(payload.routeData ?? {}),
    ...(inAppId != null
      ? {
          [IN_APP_PUSH_DATA_KEYS.serverId]: inAppId,
          [IN_APP_PUSH_DATA_KEYS.kind]: "admin_announcement",
        }
      : {}),
  };
  const msg: Record<string, unknown> = {
    to,
    title: payload.title,
    body: payload.body,
    data,
    channelId: PUSH_NOTIFICATION_CHANNEL_IDS.DEFAULT,
    priority: "default",
    sound: "default",
    collapseId: payload.collapseId,
    tag: payload.collapseId,
  };
  if (payload.subtitle) msg.subtitle = payload.subtitle;
  return msg;
}

async function sendWebPushOne(
  subscription: WebPushSubscription,
  payload: BroadcastPushPayload,
  timeoutMs: number,
  inAppId?: number,
): Promise<WebPushOutcome> {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) return "failed";

  setVapidDetails(resolveVapidSubject(), publicKey, privateKey);
  const data: Record<string, unknown> = {
    ...(payload.routeData ?? {}),
    ...(inAppId != null
      ? {
          [IN_APP_PUSH_DATA_KEYS.serverId]: inAppId,
          [IN_APP_PUSH_DATA_KEYS.kind]: "admin_announcement",
        }
      : {}),
  };
  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    subtitle: payload.subtitle,
    data,
    tag: payload.collapseId,
    collapseId: payload.collapseId,
    actions: [{ action: "open", title: "Open app" }],
    timestamp: Date.now(),
  });

  try {
    await sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, body, {
      TTL: 86400,
      timeout: timeoutMs,
    });
    return "sent";
  } catch (err) {
    const status =
      err && typeof err === "object" && "statusCode" in err
        ? Number((err as { statusCode: unknown }).statusCode)
        : undefined;
    // 404/410: the browser unsubscribed or the endpoint expired — permanent.
    if (status === 404 || status === 410) return "gone";
    if (status === undefined && err instanceof Error && /timeout|timed out/i.test(err.message)) {
      return "timeout";
    }
    return "failed";
  }
}

export async function sendBroadcastPush(
  tokenRows: readonly PushTargetRow[],
  payload: BroadcastPushPayload,
  options: PushDeliveryOptions = {},
): Promise<PushDeliveryStats> {
  const stats: PushDeliveryStats = {
    expoSent: 0,
    webSent: 0,
    failed: 0,
    timedOut: 0,
    invalidTokens: [],
    expoTickets: [],
  };
  if (tokenRows.length === 0) return stats;

  const now = options.now ?? Date.now;
  const requestTimeoutMs = options.requestTimeoutMs ?? PUSH_REQUEST_TIMEOUT_MS;
  /** Timeout for the next request, or `null` when the batch deadline leaves no room. */
  const nextTimeout = (): number | null => {
    if (options.deadlineAt == null) return requestTimeoutMs;
    const remaining = options.deadlineAt - now();
    return remaining < MIN_REQUEST_BUDGET_MS ? null : Math.min(requestTimeoutMs, remaining);
  };
  const timedOut = (count: number) => {
    stats.timedOut += count;
    stats.failed += count;
  };

  const expoMessages: { token: string; message: Record<string, unknown> }[] = [];
  const webJobs: { token: string; sub: WebPushSubscription; inAppId?: number }[] = [];

  for (const row of tokenRows) {
    const inAppId = payload.inAppIdsByUserId?.get(row.userId);

    if (row.platform === "web") {
      try {
        const sub = JSON.parse(row.token) as unknown;
        // Push-service host allowlist (FCM / Mozilla / Apple / WNS, default port, no
        // credentials) — the admin POSTs to the stored endpoint, so an arbitrary
        // https:// URL would be an SSRF primitive. Same list as surface-push-delivery.
        if (isValidWebPushSubscription(sub)) {
          webJobs.push({ token: row.token, sub, inAppId });
        } else {
          stats.failed += 1;
        }
      } catch {
        stats.failed += 1;
      }
      continue;
    }

    if (isValidExpoPushToken(row.token)) {
      expoMessages.push({
        token: row.token,
        message: buildExpoMessage(row.token, payload, inAppId),
      });
    } else {
      stats.failed += 1;
    }
  }

  for (const chunk of chunkArray(expoMessages, EXPO_PUSH_CHUNK_SIZE)) {
    const timeoutMs = nextTimeout();
    if (timeoutMs == null) {
      timedOut(chunk.length);
      continue;
    }
    try {
      // Tickets are returned in request order.
      const tickets = await sendExpoChunk(
        chunk.map((entry) => entry.message),
        timeoutMs,
      );
      tickets.forEach((ticket, index) => {
        if (ticket.status === "ok") {
          stats.expoSent += 1;
          const token = chunk[index]?.token;
          if (token && typeof ticket.id === "string" && ticket.id.length <= 64) {
            stats.expoTickets.push({ token, ticketId: ticket.id });
          }
          return;
        }
        stats.failed += 1;
        const token = chunk[index]?.token;
        if (token && ticket.details?.error === "DeviceNotRegistered") {
          stats.invalidTokens.push(token);
        }
      });
      // A missing ticket is a failure, never a success (Expo didn't confirm the send).
      if (tickets.length < chunk.length) {
        stats.failed += chunk.length - tickets.length;
      }
    } catch (err) {
      if (isAbortError(err)) timedOut(chunk.length);
      else stats.failed += chunk.length;
    }
  }

  if (webJobs.length > 0 && isWebPushConfigured()) {
    const results = await mapWithConcurrency(webJobs, WEB_PUSH_CONCURRENCY, async (job) => {
      const timeoutMs = nextTimeout();
      if (timeoutMs == null) return "timeout" as const;
      return sendWebPushOne(job.sub, payload, timeoutMs, job.inAppId);
    });
    results.forEach((outcome, index) => {
      if (outcome === "sent") {
        stats.webSent += 1;
        return;
      }
      if (outcome === "timeout") {
        timedOut(1);
        return;
      }
      stats.failed += 1;
      const token = webJobs[index]?.token;
      if (outcome === "gone" && token) stats.invalidTokens.push(token);
    });
  } else if (webJobs.length > 0) {
    stats.failed += webJobs.length;
  }

  return stats;
}

export function webPushAvailable(): boolean {
  return isWebPushConfigured();
}

export { isValidExpoPushToken };
