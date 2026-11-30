import { getApiBaseUrl, resolveApiUrl } from "./api-base-url";
import { getAppVersionHeaders, notifyVersionMetaFromResponse } from "./app-version-store";
import {
  ApiBlockedError,
  beginApiRequest,
  endApiRequest,
  isAppReloadInProgress,
} from "./cloud-api-gate";
import { isWebCookieSessionToken } from "./web-cookie-session";

export type ApiFetchOptions = RequestInit & {
  accessToken?: string;
  /**
   * When true, a 401 response is returned as-is instead of calling the registered
   * token refresher. Required for `/auth/refresh` itself so a failed refresh cannot
   * re-enter the refresher (deadlock on the single-flight promise) and leave the
   * UI stuck in a signed-in zombie state.
   *
   * Defaults to true for the credential endpoints (`/auth/guest`, `/auth/refresh`,
   * `/auth/logout`, the Google / Apple / OAuth sign-in exchanges and the TV pairing
   * create/poll calls): a 401 there means "these credentials were rejected", which
   * a token refresh cannot fix. Pass `false` to force the refresh anyway.
   */
  skipAuthRefresh?: boolean;
  /**
   * Abort the request (including reading the body) after this many ms and throw
   * an `ApiError` with `kind: "timeout"`. Defaults to {@link DEFAULT_API_TIMEOUT_MS}
   * ({@link DEFAULT_API_UPLOAD_TIMEOUT_MS} for `FormData` / `Blob` bodies); `0`
   * disables it. Composes with `signal` and Orval's `config.signal`.
   */
  timeoutMs?: number;
};

export type OrvalRequestConfig = {
  url: string;
  method: string;
  signal?: AbortSignal;
  headers?: HeadersInit;
  body?: BodyInit | null;
  /** Query parameters — orval-generated request functions pass these. */
  params?: Record<string, unknown>;
  /** JSON request body — orval-generated request functions pass this (vs `body`). */
  data?: unknown;
};

/** Default per-request timeout (headers + body). */
export const DEFAULT_API_TIMEOUT_MS = 45_000;
/** Default timeout for multipart / binary uploads (photos on a slow mobile link). */
export const DEFAULT_API_UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Why an {@link ApiError} happened:
 * - `http` — the API answered with a non-2xx status (`status` is that status).
 * - `network` — no response at all (offline, DNS, TLS, connection reset); `status` 0.
 * - `timeout` — no complete response within the timeout; `status` 0.
 * - `invalid_response` — a 2xx whose body is not the JSON the API sends (captive
 *   portal / CDN HTML page); `status` is the real status, `body` the raw text.
 */
export type ApiErrorKind = "http" | "network" | "timeout" | "invalid_response";

export type ApiErrorOptions = {
  kind?: ApiErrorKind;
  /** Individual messages (e.g. one per failed field from class-validator). */
  messages?: readonly string[];
  cause?: unknown;
  /** The response's `Retry-After`, in milliseconds (429 / 503). */
  retryAfterMs?: number;
};

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /**
   * Every message the server returned — a Nest validation failure
   * (`message: string[]`) keeps one entry per field; otherwise `[message]`.
   * `message` itself is these joined with `"; "`.
   */
  readonly messages: readonly string[];
  /** How long the server asked the client to wait before retrying, when it said so. */
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
    options: ApiErrorOptions = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ApiError";
    this.kind = options.kind ?? (status === 0 ? "network" : "http");
    this.messages = options.messages ?? [message];
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
  }
}

/** `Retry-After` as milliseconds: delta-seconds or an HTTP date; `undefined` when absent or unusable. */
export function parseRetryAfterMs(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** True when `error` is an `ApiError` for a request that never got a complete response. */
export function isApiConnectivityError(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.kind === "network" || error.kind === "timeout");
}

/**
 * Callback that mints a fresh access token when a request is rejected with 401
 * (e.g. an expired JWT). Registered by the app's auth layer via
 * {@link setTokenRefresher}. Returns the new access token, or `null` if the
 * session could not be refreshed. Keeping it here (rather than passing a refresh
 * fn per call) lets every `apiFetch` transparently recover from token expiry.
 */
type TokenRefresher = () => Promise<string | null>;
let tokenRefresher: TokenRefresher | null = null;

export function setTokenRefresher(refresher: TokenRefresher | null): void {
  tokenRefresher = refresher;
}

/** Returns the auth-layer refresher registered via {@link setTokenRefresher}. */
export function getRegisteredTokenRefresher(): TokenRefresher | null {
  return tokenRefresher;
}

export { getApiBaseUrl, resolveApiUrl } from "./api-base-url";
export { isWebCookieSessionToken, WEB_COOKIE_SESSION_TOKEN } from "./web-cookie-session";

function isWebRuntime(): boolean {
  return typeof document !== "undefined";
}

/**
 * Web cookie sessions carry no Bearer token, so on web a 401 without one may
 * still be an expired cookie session. The registered refresher answers `null`
 * (no network call) when the app has no stored session.
 */
function isLikelyWebCookieSession(): boolean {
  return isWebRuntime();
}

/** Drops trailing `/`s with a linear scan (a `/\/+$/` replace is quadratic on many `/`). */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return path.slice(0, end);
}

function pathOf(url: string): string {
  try {
    return trimTrailingSlashes(new URL(url, "http://local.invalid").pathname);
  } catch {
    return trimTrailingSlashes(url.split(/[?#]/)[0] ?? url);
  }
}

/** True for the token-rotation endpoint — must never trigger another refresh. */
function isAuthRefreshUrl(url: string): boolean {
  return pathOf(url).endsWith("/auth/refresh");
}

/**
 * Endpoints that establish or end a session from credentials in the body (or
 * none): a 401 rejects those credentials, and refreshing the current session
 * cannot change that. `/auth/tv/pairing/claim`, `/auth/link`, `/auth/me` … need
 * the current session and keep the refresh-and-retry.
 */
const CREDENTIAL_ENDPOINT =
  /\/auth\/(?:guest|refresh|logout|google(?:\/oauth)?|apple(?:\/oauth(?:\/session)?)?|oauth\/[^/]+|tv\/pairing(?:\/(?!claim$)[^/]+)?)$/;

export function isCredentialEndpoint(url: string): boolean {
  return CREDENTIAL_ENDPOINT.test(pathOf(url));
}

/**
 * True when a request may carry the session (Bearer token / cookies): relative
 * paths always resolve against the API base, while an absolute URL must share
 * the configured API base origin. Prevents leaking the access token or cookie
 * credentials to any other host a caller passes as a full URL.
 */
export function isApiOriginUrl(pathOrUrl: string): boolean {
  if (!/^https?:\/\//i.test(pathOrUrl)) return true;
  try {
    return new URL(pathOrUrl).origin === new URL(getApiBaseUrl()).origin;
  } catch {
    return false;
  }
}

function isFormDataBody(body: unknown): boolean {
  if (body == null || typeof body !== "object") return false;
  // Prefer instanceof, but RN / multi-realm runtimes can fail it — fall back to
  // duck-typing so we never force Content-Type: application/json on multipart.
  if (typeof FormData !== "undefined" && body instanceof FormData) return true;
  return (
    typeof (body as FormData).append === "function" &&
    Object.prototype.toString.call(body) === "[object FormData]"
  );
}

function isBinaryBody(body: unknown): boolean {
  if (body == null || typeof body !== "object") return false;
  return (
    (typeof Blob !== "undefined" && body instanceof Blob) ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body)
  );
}

function headersRecord(init?: HeadersInit): Record<string, string> {
  if (!init) return {};
  if (typeof Headers !== "undefined" && init instanceof Headers) {
    const out: Record<string, string> = {};
    init.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(init)) {
    return Object.fromEntries(init);
  }
  return { ...(init as Record<string, string>) };
}

/** One query value as text: `Date` → ISO 8601, objects → JSON, the rest → `String`. */
function queryValue(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

/**
 * Serialises Orval `params`: arrays become repeated keys (`?tag=a&tag=b`), `Date`
 * an ISO string, `null` / `undefined` (also inside arrays) are left out.
 */
export function serializeQueryParams(params: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null) continue;
    if (Array.isArray(value)) {
      for (const item of value) if (item != null) query.append(key, queryValue(item));
      continue;
    }
    query.append(key, queryValue(value));
  }
  return query.toString();
}

/**
 * Server message(s) from an error body: Nest sends `message` as a string or,
 * for class-validator failures, an array of strings.
 */
function errorMessages(body: unknown): string[] {
  if (typeof body !== "object" || body === null || !("message" in body)) return [];
  const message = (body as { message: unknown }).message;
  if (typeof message === "string") return message.trim() ? [message] : [];
  if (Array.isArray(message)) {
    return message.filter((m): m is string => typeof m === "string" && m.trim().length > 0);
  }
  return [];
}

/** Response body: `undefined` when empty, parsed JSON, or the raw text when it isn't JSON. */
async function readBody(response: Response): Promise<{ body: unknown; json: boolean }> {
  const read = response as Partial<Pick<Response, "text" | "json">>;
  if (typeof read.text !== "function") {
    // Minimal Response-likes (some test doubles) only implement json(): keep the
    // old lenient read there (an unparseable body reads as `undefined`).
    try {
      return { body: await read.json?.call(response), json: true };
    } catch {
      return { body: undefined, json: true };
    }
  }
  const text = await read.text.call(response);
  if (!text.trim()) return { body: undefined, json: true };
  try {
    return { body: JSON.parse(text), json: true };
  } catch {
    return { body: text, json: false };
  }
}

type Deadline = {
  signal: AbortSignal;
  /** Settles `promise`, or rejects as soon as the request is aborted (even if fetch ignores signals). */
  race<T>(promise: Promise<T>): Promise<T>;
  timedOut(): boolean;
  /** Aborted by the caller's signal (vs the timeout). */
  callerAborted(): boolean;
  dispose(): void;
};

/**
 * One AbortSignal for the request that fires on the first of: the caller's
 * `options.signal`, Orval's `config.signal`, or the timeout. Built by hand —
 * `AbortSignal.any` / `AbortSignal.timeout` are missing on older Hermes.
 */
function createDeadline(signals: readonly (AbortSignal | null | undefined)[], timeoutMs: number) {
  const controller = new AbortController();
  const sources = signals.filter((s): s is AbortSignal => s != null);
  let timedOut = false;
  let callerAborted = false;
  const listeners: Array<[AbortSignal, () => void]> = [];
  const abortWaiters = new Set<(reason: unknown) => void>();

  const abort = (reason: unknown) => {
    if (controller.signal.aborted) return;
    controller.abort(reason);
    for (const reject of abortWaiters) reject(reason);
    abortWaiters.clear();
  };

  for (const source of sources) {
    if (source.aborted) {
      callerAborted = true;
      abort(source.reason ?? abortError());
      break;
    }
    const onAbort = () => {
      callerAborted = true;
      abort(source.reason ?? abortError());
    };
    source.addEventListener("abort", onAbort);
    listeners.push([source, onAbort]);
  }

  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs) && !controller.signal.aborted
      ? setTimeout(() => {
          timedOut = true;
          abort(abortError("The request timed out"));
        }, timeoutMs)
      : undefined;

  const deadline: Deadline = {
    signal: controller.signal,
    race<T>(promise: Promise<T>): Promise<T> {
      if (controller.signal.aborted) {
        promise.catch(() => {});
        return Promise.reject(controller.signal.reason ?? abortError());
      }
      return new Promise<T>((resolve, reject) => {
        abortWaiters.add(reject);
        promise.then(
          (value) => {
            abortWaiters.delete(reject);
            resolve(value);
          },
          (error: unknown) => {
            abortWaiters.delete(reject);
            reject(error);
          },
        );
      });
    },
    timedOut: () => timedOut,
    callerAborted: () => callerAborted,
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      for (const [source, onAbort] of listeners) source.removeEventListener("abort", onAbort);
      abortWaiters.clear();
    },
  };
  return deadline;
}

function abortError(message = "The operation was aborted"): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

/** Maps a fetch / body-read failure onto an `ApiError` (caller aborts are rethrown as-is). */
function transportError(error: unknown, deadline: Deadline, timeoutMs: number): unknown {
  if (error instanceof ApiError || error instanceof ApiBlockedError) return error;
  if (deadline.timedOut()) {
    return new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)}s`, 0, undefined, {
      kind: "timeout",
      cause: error,
    });
  }
  // A cancelled request (React Query unmount, caller abort) is not a failure.
  if (deadline.callerAborted()) return error;
  const message =
    error instanceof Error && error.message.trim() ? error.message : "Network request failed";
  return new ApiError(message, 0, undefined, { kind: "network", cause: error });
}

function retryAfterOption(response: Response): { retryAfterMs?: number } {
  const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));
  return retryAfterMs === undefined ? {} : { retryAfterMs };
}

export async function apiFetch<T>(
  config: OrvalRequestConfig,
  options: ApiFetchOptions = {},
): Promise<T> {
  if (isAppReloadInProgress()) {
    throw new ApiBlockedError(config.method, config.url);
  }

  const {
    accessToken,
    skipAuthRefresh: skipAuthRefreshOption,
    timeoutMs: timeoutOption,
    headers,
    signal: callerSignal,
    ...requestInit
  } = options;
  let targetUrl = resolveApiUrl(config.url);
  const sendsSession = isApiOriginUrl(config.url);
  const skipAuthRefresh = skipAuthRefreshOption ?? isCredentialEndpoint(targetUrl);

  // orval-generated calls pass query params separately; append them to the URL.
  if (config.params) {
    const queryString = serializeQueryParams(config.params);
    if (queryString) targetUrl += (targetUrl.includes("?") ? "&" : "?") + queryString;
  }

  // Accept both a raw `body` (hand-written callers) and orval's `data` (JSON body).
  const requestBody =
    config.body ?? (config.data != null ? JSON.stringify(config.data) : undefined);
  const formData = isFormDataBody(requestBody);
  const timeoutMs =
    timeoutOption ??
    (formData || isBinaryBody(requestBody)
      ? DEFAULT_API_UPLOAD_TIMEOUT_MS
      : DEFAULT_API_TIMEOUT_MS);

  const webHeaders: Record<string, string> = isWebRuntime()
    ? {
        "x-munib-tracker-client": "web",
        "x-client-platform": "web",
      }
    : {};

  beginApiRequest();
  const deadline = createDeadline([callerSignal, config.signal], timeoutMs);
  try {
    const send = (token?: string): Promise<Response> => {
      const requestHeaders: Record<string, string> = {
        // Let the runtime set multipart boundaries for FormData.
        ...(formData ? {} : { "Content-Type": "application/json" }),
        ...getAppVersionHeaders(),
        ...webHeaders,
        ...headersRecord(config.headers),
        ...headersRecord(headers),
      };
      if (formData) {
        // Orval often injects Content-Type: application/json — drop it for multipart.
        delete requestHeaders["Content-Type"];
        delete requestHeaders["content-type"];
      }
      // Web cookie sessions store the marker — never send it as Bearer.
      if (sendsSession && token && !isWebCookieSessionToken(token)) {
        requestHeaders.Authorization = `Bearer ${token}`;
      }
      return deadline.race(
        fetch(targetUrl, {
          ...requestInit,
          method: config.method,
          body: requestBody,
          signal: deadline.signal,
          // Cookies only travel to the API origin; other hosts get the fetch default.
          credentials: sendsSession ? "include" : "same-origin",
          headers: requestHeaders,
        }),
      );
    };

    let response: Response;
    try {
      response = await send(accessToken);

      // Transparently recover from an expired access token: refresh once and retry.
      // Cookie sessions (no Bearer) also refresh on 401 when a refresher is registered.
      // Never refresh the refresh call itself — that deadlocks the single-flight
      // refresher and leaves sessionStorage/UI looking signed in after a real 401.
      if (
        response.status === 401 &&
        sendsSession &&
        !skipAuthRefresh &&
        !isAuthRefreshUrl(targetUrl) &&
        tokenRefresher &&
        !isAppReloadInProgress() &&
        (accessToken || isLikelyWebCookieSession())
      ) {
        const refreshed = await deadline.race(tokenRefresher());
        if (refreshed && refreshed !== accessToken) {
          response = await send(isWebCookieSessionToken(refreshed) ? undefined : refreshed);
        } else if (isWebCookieSessionToken(refreshed) || (refreshed && !accessToken)) {
          response = await send(undefined);
        }
      }
    } catch (error) {
      throw transportError(error, deadline, timeoutMs);
    }

    notifyVersionMetaFromResponse(response);

    if (response.status === 204 || response.status === 205) {
      return undefined as T;
    }

    let parsed: { body: unknown; json: boolean };
    try {
      parsed = await deadline.race(readBody(response));
    } catch (error) {
      throw transportError(error, deadline, timeoutMs);
    }
    const { body, json } = parsed;

    if (!response.ok) {
      const messages = errorMessages(body);
      throw new ApiError(
        messages.length > 0 ? messages.join("; ") : `Request failed with status ${response.status}`,
        response.status,
        body,
        {
          kind: "http",
          ...(messages.length > 0 ? { messages } : {}),
          ...retryAfterOption(response),
        },
      );
    }

    if (!json) {
      // A 2xx that isn't the API's JSON (captive portal, CDN error page): never
      // hand it to the caller as if it were the typed payload.
      throw new ApiError(
        `Unexpected non-JSON response (status ${response.status})`,
        response.status,
        body,
        { kind: "invalid_response" },
      );
    }

    return body as T;
  } finally {
    deadline.dispose();
    endApiRequest();
  }
}
