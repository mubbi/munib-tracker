import type {
  OssContentDownloadFailureMeta,
  OssContentKind,
} from "@munib-tracker/shared/types/oss-content-download-failure";
import { Platform } from "react-native";

import { LruMap } from "@/lib/lru-map";
import {
  classifyFetchError,
  reportOssContentDownloadFailure,
} from "@/lib/report-oss-content-download-failure";

/**
 * In-memory cache for immutable CDN JSON (Qur'an editions, hadith corpora).
 * Scripture data never changes — once fetched in-process, skip the network.
 * Capped so browsing many editions cannot grow RAM without bound.
 */

const MAX_CACHED_URLS = 48;
const memory = new LruMap<string, unknown>(MAX_CACHED_URLS);
/**
 * Downloads in progress, by URL: concurrent callers (e.g. several cards on one
 * screen) share one request instead of each decoding the same body, which on
 * a low-memory Android device is enough to exhaust the Java heap.
 */
const inFlight = new Map<string, Promise<unknown>>();

/** Optional identifying context so CDN failures can be reported to Sentry + API. */
export type StaticJsonFetchContext = {
  contentKind: OssContentKind;
  contentKey: string;
  sourceProvider: string;
  contentMeta?: OssContentDownloadFailureMeta;
};

/** @internal Test helper — reset the in-memory JSON cache. */
export function clearStaticJsonCache(): void {
  memory.clear();
  inFlight.clear();
}

const JSDELIVR_GH_RE =
  /^https:\/\/(?:cdn|fastly|gcore)\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/;

/**
 * Fallback URLs for a jsDelivr GitHub URL.
 *
 * jsDelivr refuses files from repos over its 50 MB package limit until it has
 * warmed them (`403 Package size exceeded …`, sometimes 404), and it is
 * DNS-blocked on some networks. fawazahmed0/quran-api, hadith-api and
 * spa5k/tafsir_api are all such repos, so any uncached surah/collection could
 * fail. GitHub raw serves the same file at the same ref (with
 * `Access-Control-Allow-Origin: *`), so it is a drop-in mirror.
 */
export function staticJsonMirrorUrls(url: string): string[] {
  const match = JSDELIVR_GH_RE.exec(url);
  if (!match) return [];
  const [, owner, repo, ref, path] = match;
  return [`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`];
}

class StaticJsonHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
    this.name = "StaticJsonHttpError";
  }
}

/**
 * Default body cap. The largest payload the app fetches today is a full
 * Bengali Sahih al-Bukhari edition (~14.7 MB); a Qur'an / tafsir surah is
 * at most a few MB. 32 MiB leaves headroom without letting a broken or hostile
 * mirror fill memory and the AsyncStorage content cache.
 */
export const STATIC_JSON_MAX_BYTES = 32 * 1024 * 1024;

/**
 * Default time budget per candidate URL. On native the global `fetch` resolves
 * only once the whole body has arrived, so this bounds the full download; a
 * blackholed jsDelivr then moves on to the GitHub raw mirror instead of
 * spinning forever. Whole hadith collections pass a longer budget.
 */
export const STATIC_JSON_TIMEOUT_MS = 30_000;

export type StaticJsonFetchOptions = {
  /** Body cap in bytes (default {@link STATIC_JSON_MAX_BYTES}). */
  maxBytes?: number;
  /** Per-candidate time budget in ms (default {@link STATIC_JSON_TIMEOUT_MS}). */
  timeoutMs?: number;
  /** Caller cancellation: aborts the current attempt and skips the mirrors. */
  signal?: AbortSignal;
  /**
   * Structural check run before the payload is returned or cached. A payload
   * that fails it is never cached; the next mirror is tried.
   */
  validate?: (data: unknown) => boolean;
  /**
   * True when a well-formed payload has no content (upstream publishes some
   * surahs as `[]`). Treated like a failed download: never cached, the retry and
   * mirrors are tried, then reported as `empty_payload`.
   */
  isEmpty?: (data: unknown) => boolean;
  /**
   * Ask the primary URL once more before moving on to the mirrors (default
   * false). The second request bypasses the HTTP cache, so a stale copy of a
   * moving ref (`@main`) is not served twice. Skipped after a timeout: a hung
   * host would only double the wait.
   */
  retryPrimary?: boolean;
  /**
   * Keep the parsed payload in the in-process LRU (default true). Turn off for
   * multi-MB payloads the caller keeps in a processed form, so RAM does not
   * hold the same corpus twice.
   */
  memoryCache?: boolean;
};

class StaticJsonTooLargeError extends Error {
  constructor(bytes: number, maxBytes: number, url: string) {
    super(`Response too large (${bytes} bytes, cap ${maxBytes}) for ${url}`);
    this.name = "StaticJsonTooLargeError";
  }
}

class StaticJsonShapeError extends Error {
  constructor(url: string) {
    super(`Unexpected JSON shape for ${url}`);
    this.name = "StaticJsonShapeError";
  }
}

/** Every host answered with a well-formed payload that has no content. */
export class StaticJsonEmptyError extends Error {
  constructor(url: string) {
    super(`Empty payload for ${url}`);
    this.name = "StaticJsonEmptyError";
  }
}

/** Message matches the connectivity classifier ("timed out"), so it stays out of Sentry. */
class StaticJsonTimeoutError extends Error {
  constructor(ms: number, url: string) {
    super(`Request timed out after ${ms} ms for ${url}`);
    this.name = "StaticJsonTimeoutError";
  }
}

/**
 * UTF-8 byte length of `text`, as `TextEncoder` would encode it, without
 * needing `TextEncoder` (absent on some runtimes) or allocating the bytes:
 * a surrogate pair is 4 bytes and a lone surrogate 3 (it encodes as U+FFFD).
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** UTF-8 size of `text` when over `maxBytes`; only counted when the cheap bound can't decide. */
function exceedsBytes(text: string, maxBytes: number): number | null {
  // Every UTF-16 code unit is 1–3 UTF-8 bytes (a 4-byte pair is two units).
  if (text.length * 3 <= maxBytes) return null;
  // Already over on the 1-byte lower bound: refuse without walking the body.
  if (text.length > maxBytes) return text.length;
  const bytes = utf8ByteLength(text);
  return bytes > maxBytes ? bytes : null;
}

async function fetchJsonOnce<T>(
  url: string,
  options: StaticJsonFetchOptions,
  bypassHttpCache: boolean,
): Promise<T> {
  const maxBytes = options.maxBytes ?? STATIC_JSON_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? STATIC_JSON_TIMEOUT_MS;
  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  const onCallerAbort = () => controller?.abort();
  options.signal?.addEventListener("abort", onCallerAbort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced rather than relying on `fetch` honouring the signal, so even a
  // transport that ignores aborts lets the mirror loop move on.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new StaticJsonTimeoutError(timeoutMs, url));
    }, timeoutMs);
  });
  const attempt = async (): Promise<T> => {
    const init: RequestInit = {
      ...(bypassHttpCache
        ? { cache: "reload" as const }
        : Platform.OS === "web"
          ? { cache: "force-cache" as const }
          : {}),
      ...(controller ? { signal: controller.signal } : {}),
    };
    const res = await fetch(url, init);
    if (!res.ok) throw new StaticJsonHttpError(res.status, url);
    // A compressed transfer reports the smaller encoded size, so this can only
    // under-count: a declared length over the cap is always really too large.
    const declared = Number(res.headers?.get?.("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new StaticJsonTooLargeError(declared, maxBytes, url);
    }
    const text = await res.text();
    const tooLarge = exceedsBytes(text, maxBytes);
    if (tooLarge != null) throw new StaticJsonTooLargeError(tooLarge, maxBytes, url);
    const data: unknown = JSON.parse(text);
    if (options.validate && !options.validate(data)) throw new StaticJsonShapeError(url);
    if (options.isEmpty?.(data)) throw new StaticJsonEmptyError(url);
    return data as T;
  };
  try {
    return await Promise.race([attempt(), timeout]);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }
}

function callerAborted(options: StaticJsonFetchOptions): boolean {
  return options.signal?.aborted === true;
}

/**
 * Fetch JSON from a static CDN URL. Returns a cached value when this process
 * has already fetched the same URL, and joins a download of it already in
 * progress (unless `options.signal` is given). On web, also asks the browser HTTP cache
 * to reuse prior responses (`cache: "force-cache"`).
 *
 * jsDelivr GitHub URLs fall back to GitHub raw ({@link staticJsonMirrorUrls})
 * on any HTTP / network failure, a timeout ({@link StaticJsonFetchOptions.timeoutMs})
 * or a payload that fails `validate` / `isEmpty`, so a transient or hung jsDelivr is invisible.
 * Bodies over {@link StaticJsonFetchOptions.maxBytes} are refused.
 *
 * When `context` is provided, failures (after every mirror) are reported
 * (deduped) to Sentry and the API. A caller abort is rethrown unreported.
 */
export async function fetchStaticJson<T>(
  url: string,
  context?: StaticJsonFetchContext,
  options: StaticJsonFetchOptions = {},
): Promise<T> {
  const hit = memory.get(url);
  if (hit !== undefined) return hit as T;

  // A cancellable call owns its request: another caller's abort must not reject it.
  if (options.signal) return fetchFromCandidates<T>(url, context, options);
  const pending = inFlight.get(url);
  if (pending) return pending as Promise<T>;
  const request = fetchFromCandidates<T>(url, context, options).finally(() => {
    inFlight.delete(url);
  });
  inFlight.set(url, request);
  return request;
}

async function fetchFromCandidates<T>(
  url: string,
  context: StaticJsonFetchContext | undefined,
  options: StaticJsonFetchOptions,
): Promise<T> {
  const attempts = [
    { candidate: url, isRetry: false },
    ...(options.retryPrimary ? [{ candidate: url, isRetry: true }] : []),
    ...staticJsonMirrorUrls(url).map((candidate) => ({ candidate, isRetry: false })),
  ];
  let firstError: unknown;
  for (const { candidate, isRetry } of attempts) {
    if (callerAborted(options)) break;
    if (isRetry && firstError instanceof StaticJsonTimeoutError) continue;
    try {
      const data = await fetchJsonOnce<T>(candidate, options, isRetry);
      if (options.memoryCache !== false) memory.set(url, data);
      return data;
    } catch (error) {
      if (callerAborted(options)) throw error;
      // "The file is empty" says more than a blocked or failing sibling host.
      if (error instanceof StaticJsonEmptyError && !(firstError instanceof StaticJsonEmptyError)) {
        firstError = error;
      }
      firstError ??= error;
      // A 2xx body that isn't JSON (or is over the cap) is a content problem —
      // the mirror serves the same bytes, so don't bother retrying it.
      if (error instanceof SyntaxError || error instanceof StaticJsonTooLargeError) break;
    }
  }

  if (callerAborted(options)) {
    throw firstError ?? options.signal?.reason ?? new Error(`Aborted: ${url}`);
  }
  const error = firstError;
  if (context) {
    if (error instanceof StaticJsonHttpError) {
      reportOssContentDownloadFailure({
        ...context,
        sourceUrl: url,
        errorCode: "http_error",
        errorMessage: error.message,
        httpStatus: error.status,
        error,
      });
    } else {
      const classified = classifyFetchError(error);
      // Prefer parse_error when JSON body is unreadable after a successful HTTP status.
      // An over-cap body is a download problem, a wrong shape a parse problem
      // (decided here: their messages embed the `.json` URL).
      const errorCode =
        error instanceof StaticJsonTooLargeError
          ? "download_failed"
          : error instanceof StaticJsonEmptyError
            ? "empty_payload"
            : error instanceof StaticJsonShapeError
              ? "parse_error"
              : classified.errorCode === "download_failed" && error instanceof SyntaxError
                ? "parse_error"
                : classified.errorCode;
      reportOssContentDownloadFailure({
        ...context,
        sourceUrl: url,
        ...classified,
        errorCode,
        error,
      });
    }
  }
  throw error;
}
