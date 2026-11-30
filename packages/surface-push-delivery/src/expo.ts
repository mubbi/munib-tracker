import { isValidExpoPushToken } from "@munib-tracker/shared/push-validators";

import { PUSH_REQUEST_TIMEOUT_MS } from "./constants.js";
import type { SurfaceSender, SurfaceSendResult } from "./types.js";

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo accepts up to 1,000 receipt ids per `getReceipts` request. */
export const EXPO_RECEIPTS_PER_REQUEST = 1_000;

export type ExpoPushTicket = {
  status: "ok" | "error";
  /** Ticket id (status `ok`), used to fetch the push receipt later. */
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
};

export type ExpoPushReceipt = {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
};

export type ExpoHttpOptions = {
  /** Injected for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Per-request deadline (default {@link PUSH_REQUEST_TIMEOUT_MS}). */
  timeoutMs?: number;
};

/** Expo token format check — the shared rule (`@munib-tracker/shared/push-validators`). */
export { isValidExpoPushToken };

function resolveHttp(options: ExpoHttpOptions | undefined): {
  fetchImpl: typeof fetch;
  timeoutMs: number;
} {
  return {
    fetchImpl: options?.fetchImpl ?? ((input, init) => fetch(input, init)),
    timeoutMs: options?.timeoutMs ?? PUSH_REQUEST_TIMEOUT_MS,
  };
}

/**
 * Sends a silent, high-priority Expo data notification. The Android app's
 * module-scope notification task applies the phase payload to the existing
 * ongoing / Live Update notification.
 */
export function createExpoPushSender(options?: ExpoHttpOptions): SurfaceSender {
  const { fetchImpl, timeoutMs } = resolveHttp(options);
  return {
    channel: "expo",
    async send(target: string, payloadJson: string): Promise<SurfaceSendResult> {
      const token = target.trim();
      if (!isValidExpoPushToken(token)) {
        return {
          ok: false,
          reason: "Invalid Expo push token",
          retryable: false,
          invalidateToken: true,
        };
      }

      try {
        JSON.parse(payloadJson);
      } catch {
        return {
          ok: false,
          reason: "Malformed Expo surface payload",
          retryable: false,
          invalidateToken: false,
        };
      }

      try {
        // The signal also bounds reading the body, so a stalled response can't
        // outlive the job lease either.
        const response = await fetchImpl(EXPO_PUSH_URL, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            to: token,
            priority: "high",
            ttl: 3600,
            _contentAvailable: true,
            data: {
              type: "salah_surface_phase",
              version: 1,
              payload: payloadJson,
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        const httpFailure = expoHttpFailure(response);
        if (httpFailure) return httpFailure;

        const result = (await response.json()) as {
          data?: ExpoPushTicket | ExpoPushTicket[];
        };
        const ticket = Array.isArray(result.data) ? result.data[0] : result.data;
        return expoTicketResult(ticket);
      } catch (error) {
        return expoNetworkFailure(error);
      }
    },
  };
}

/** Non-2xx Expo Push HTTP response → failure (429 / 5xx retryable), else `null`. */
export function expoHttpFailure(response: {
  ok: boolean;
  status: number;
}): SurfaceSendResult | null {
  if (response.status === 429 || response.status >= 500) {
    return {
      ok: false,
      status: response.status,
      reason: `Transient Expo Push failure (${response.status})`,
      retryable: true,
      invalidateToken: false,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      reason: `Expo Push rejected request (${response.status})`,
      retryable: false,
      invalidateToken: false,
    };
  }
  return null;
}

/**
 * One Expo push ticket → send result (`DeviceNotRegistered` invalidates the
 * token). A missing ticket is not proof of acceptance: it is a retryable
 * failure, never a success.
 */
export function expoTicketResult(ticket: ExpoPushTicket | undefined): SurfaceSendResult {
  if (!ticket) {
    return {
      ok: false,
      reason: "Missing Expo Push ticket",
      retryable: true,
      invalidateToken: false,
    };
  }
  if (ticket.status === "ok") {
    return typeof ticket.id === "string" && ticket.id
      ? { ok: true, ticketId: ticket.id }
      : { ok: true };
  }
  const errorCode = ticket.details?.error;
  if (errorCode === "DeviceNotRegistered") {
    return {
      ok: false,
      reason: ticket.message ?? errorCode,
      retryable: false,
      invalidateToken: true,
    };
  }
  return {
    ok: false,
    reason: ticket.message ?? errorCode ?? "Expo Push ticket failed",
    retryable: errorCode === "MessageRateExceeded",
    invalidateToken: false,
  };
}

/** True when the error is our request deadline firing (or an abort). */
export function isRequestTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

export function expoNetworkFailure(error: unknown): SurfaceSendResult {
  return {
    ok: false,
    reason: isRequestTimeout(error)
      ? "Expo Push request timed out"
      : error instanceof Error
        ? error.message
        : "Expo Push network error",
    retryable: true,
    invalidateToken: false,
  };
}

/** True when a receipt reports the device token as dead (uninstall / revoked). */
export function isDeviceNotRegisteredReceipt(receipt: ExpoPushReceipt | undefined): boolean {
  return receipt?.status === "error" && receipt.details?.error === "DeviceNotRegistered";
}

/**
 * Fetch Expo push receipts for ticket ids. Ids Expo has no receipt for yet
 * (still processing) are absent from the map. Throws on a transport / HTTP
 * failure so the caller leaves the tickets for the next tick.
 */
export async function fetchExpoPushReceipts(
  ticketIds: readonly string[],
  options?: ExpoHttpOptions,
): Promise<Map<string, ExpoPushReceipt>> {
  const { fetchImpl, timeoutMs } = resolveHttp(options);
  const receipts = new Map<string, ExpoPushReceipt>();
  for (let start = 0; start < ticketIds.length; start += EXPO_RECEIPTS_PER_REQUEST) {
    const ids = ticketIds.slice(start, start + EXPO_RECEIPTS_PER_REQUEST);
    const response = await fetchImpl(EXPO_RECEIPTS_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Expo receipts request failed (${response.status})`);
    }
    const parsed = (await response.json()) as { data?: Record<string, ExpoPushReceipt> };
    const data = parsed.data && typeof parsed.data === "object" ? parsed.data : {};
    for (const id of ids) {
      const receipt = data[id];
      if (receipt && typeof receipt === "object") receipts.set(id, receipt);
    }
  }
  return receipts;
}
