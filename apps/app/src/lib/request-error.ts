import type { TFunction } from "i18next";

/**
 * Why a request (or a feature that depends on one) failed, as far as the user
 * needs to know:
 * - `offline` — the request never reached a server (no connection, DNS, timeout).
 * - `server` — the Munib Tracker API answered with a 5xx / 429 / 408.
 * - `unknown` — anything else (4xx, third-party CDN, parse errors, bugs).
 */
export type RequestFailureKind = "offline" | "server" | "unknown";

/**
 * Messages fetch implementations use when the request never got a response:
 * RN `Network request failed`, Chrome `Failed to fetch`, Safari `Load failed`,
 * Firefox `NetworkError when attempting to fetch resource`, native download
 * errors (Android `UnknownHostException`, iOS "not connected to the internet")
 * and timeouts. Mirrors `CONNECTIVITY_RE` in report-oss-content-download-failure
 * minus aborts (a cancelled request is not a connection problem).
 */
const NETWORK_MESSAGE =
  /network request failed|failed to fetch|\bload failed|networkerror|network error|network connection was lost|appears to be offline|not connected to the internet|internet connection|could not connect to the server|unable to resolve host|unknownhostexception|no address associated with hostname|connectexception|sockettimeoutexception|socketexception|timed out|timeout|err_internet_disconnected|err_name_not_resolved|err_network|enotfound|econnrefused|econnreset|enetunreach|etimedout/i;

/**
 * Typed app errors that already know they are connectivity failures:
 * `MasjidApiError` (`kind: "offline"`), `MorphologyError` / `PracticeError`
 * (`code: "no-connection"`).
 */
function isTypedOffline(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  // A lazy screen / section chunk that could not download (Expo web).
  if ((error as { name?: unknown }).name === "AsyncRequireError") return true;
  const { kind, code } = error as { kind?: unknown; code?: unknown };
  return kind === "offline" || code === "no-connection";
}

/**
 * HTTP status of an `ApiError` from `@munib-tracker/api-client` (duck-typed so
 * this module stays out of the API client graph and survives its Jest mock).
 */
function apiErrorStatus(error: unknown): number | null {
  if (!(error instanceof Error) || error.name !== "ApiError") return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

/** True for a fetch that never reached a server (vs. an HTTP error response). */
export function isNetworkFailure(error: unknown): boolean {
  const status = apiErrorStatus(error);
  if (status !== null) return status === 0;
  return isTypedOffline(error) || NETWORK_MESSAGE.test(messageOf(error));
}

/** True when the Munib Tracker API itself failed (overloaded, down, timing out). */
export function isServerFailure(error: unknown): boolean {
  const status = apiErrorStatus(error);
  if (status === null) return false;
  return status >= 500 || status === 429 || status === 408;
}

/**
 * Classifies a failure for user-facing copy. Pass `online: false` when the
 * device is known to be offline (e.g. from `useIsOnline`) — that wins.
 */
export function classifyRequestFailure(error: unknown, online = true): RequestFailureKind {
  if (!online || isNetworkFailure(error)) return "offline";
  if (isServerFailure(error)) return "server";
  return "unknown";
}

/**
 * One calm sentence for a failed load / action, matched to the cause:
 * needs-internet, Munib Tracker server trouble, or a generic retry line.
 * `fallback` replaces the generic line (e.g. "Couldn't save your changes.").
 */
export function requestFailureMessage(
  t: TFunction,
  error: unknown,
  options: { online?: boolean; fallback?: string } = {},
): string {
  switch (classifyRequestFailure(error, options.online)) {
    case "offline":
      return t("uiFeedback.needsInternet");
    case "server":
      return t("uiFeedback.serverError");
    default:
      return options.fallback ?? t("uiFeedback.loadFailed");
  }
}
