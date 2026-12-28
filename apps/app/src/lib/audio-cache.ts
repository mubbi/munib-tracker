import type { OssContentErrorCode } from "@munib-tracker/shared/types/oss-content-download-failure";
import { Paths } from "expo-file-system";
import { Platform } from "react-native";
import { shouldCacheAudio } from "@/lib/cache-prefs";
import { classifyOssAudioUri } from "@/lib/classify-oss-audio-uri";
import {
  deletePath,
  directoryExists,
  documentDirectoryUri,
  downloadToUri,
  ensureDirectory,
  fileInfo,
  listDirectory,
} from "@/lib/native-file-store";
import {
  classifyFetchError,
  reportOssContentDownloadFailure,
} from "@/lib/report-oss-content-download-failure";
import { staticJsonMirrorUrls } from "@/lib/static-json-fetch";

const HTTP_RANGE_NOT_SATISFIABLE = 416;

/**
 * Centralized offline store for streamed audio (Qur'an recitation & translation,
 * duas, adhkar, duroods, the 99 Names, adhan). Every content type funnels its
 * remote MP3 through {@link resolveCachedAudioUri} before playback, so caching is
 * transparent to callers.
 *
 * Native: downloads once into a persistent app-documents folder and replays the
 * local file forever — it is never evicted automatically, only when the user
 * clears it from Settings → Offline data ({@link clearAudioCache}).
 *
 * Web: caches the full clip in the Cache Storage API (bucket `munib-audio-v1`,
 * shared with `public/expo-service-worker.js`) and replays it from a `blob:`
 * object URL. Because the object URL is backed by an in-memory Blob, the media
 * element serves every byte (and every seek `Range`) locally — it never hits the
 * network again. This runs entirely in the app, so it works identically in dev
 * and production and does not depend on the service worker controlling the page.
 */

function reportAudioDownloadFailure(
  remoteUri: string,
  input: {
    errorCode?: OssContentErrorCode;
    errorMessage: string;
    httpStatus?: number;
    error?: unknown;
  },
): void {
  const classified = classifyOssAudioUri(remoteUri);
  reportOssContentDownloadFailure({
    ...classified,
    sourceUrl: remoteUri,
    errorCode: input.errorCode ?? (input.httpStatus != null ? "http_error" : "download_failed"),
    errorMessage: input.errorMessage,
    httpStatus: input.httpStatus,
    error: input.error,
  });
}

// Persistent (documents) rather than the OS-evictable cache directory, so a
// downloaded recitation keeps replaying locally until the user clears it.
// Same `<documents>/munib-audio/` folder older (legacy-API) builds wrote to.
function audioCacheDir(): string {
  return `${documentDirectoryUri() ?? ""}munib-audio/`;
}

/** Dedupe concurrent downloads of the same remote URL (native). */
const inflight = new Map<string, Promise<string>>();

/**
 * Stable short cache key for a remote URL.
 *
 * Encoding the full URL into the filename (previous approach) exceeds Unix/iOS
 * `NAME_MAX` (255) for long CDN paths — notably Kiwifu/adhan-mp3 clips whose
 * Arabic filenames percent-encode to 200+ char URLs. Downloads then fail or
 * hang and native playback waits forever on {@link resolveCachedAudioUri}.
 */
function cacheKeyFor(remoteUri: string): string {
  // FNV-1a 64-bit → 16 hex chars (collision risk negligible for our URL set).
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < remoteUri.length; i++) {
    hash ^= BigInt(remoteUri.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash.toString(16).padStart(16, "0");
}

function localPathFor(remoteUri: string): string {
  return `${audioCacheDir()}${cacheKeyFor(remoteUri)}.mp3`;
}

/** Whether the native file store is usable (false on web / before FS is ready). */
function nativeStoreAvailable(): boolean {
  return Platform.OS !== "web" && Boolean(documentDirectoryUri());
}

/**
 * Keep this much free disk (bytes) before persisting any more audio. Below it we
 * stop writing new clips and stream from the network instead, so a nearly-full
 * device is never pushed over the edge by the offline cache.
 */
const MIN_FREE_DISK_BYTES = 250 * 1024 * 1024; // 250 MB
/** Native disk reads aren't free — reuse the last reading for a short window. */
const FREE_DISK_TTL_MS = 15_000;
let cachedFreeDisk: { bytes: number; at: number } | null = null;

/**
 * Whether there's enough headroom to persist another clip on device. Defaults to
 * `true` whenever free space can't be determined (API unavailable or throwing),
 * so caching keeps working everywhere — we only *skip* it when we positively
 * know the disk is low, degrading gracefully to streaming the remote URL.
 */
async function hasRoomToCacheNative(): Promise<boolean> {
  const now = Date.now();
  if (cachedFreeDisk && now - cachedFreeDisk.at < FREE_DISK_TTL_MS) {
    return cachedFreeDisk.bytes >= MIN_FREE_DISK_BYTES;
  }
  try {
    // Space the app can actually use (excludes system-reserved blocks).
    const free = Paths.availableDiskSpace;
    if (typeof free !== "number" || !Number.isFinite(free)) return true;
    cachedFreeDisk = { bytes: free, at: now };
    return free >= MIN_FREE_DISK_BYTES;
  } catch {
    return true;
  }
}

// ── Web (Cache Storage + blob URLs) ──────────────────────────────────────────

/** Shared with the service worker so Settings size/clear stays consistent. */
const WEB_AUDIO_CACHE = "munib-audio-v1";
/** Cap resident object URLs so long sessions don't leak Blob memory. Sized above
 *  the largest surah (Al-Baqarah, 286 ayahs) so the playing clip is never evicted
 *  mid-queue. */
const MAX_WEB_OBJECT_URLS = 512;

/** remoteUri → `blob:` object URL for clips resolved this session (LRU-ordered). */
const webObjectUrls = new Map<string, string>();
/** Dedupe concurrent resolves of the same remote URL (web). */
const webInflight = new Map<string, Promise<string>>();

/**
 * Whether the user allows saving streamed audio to on-device storage. Defaults
 * to true when unset so existing installs keep caching until they opt out.
 */
export function isAudioLocalCacheEnabled(): boolean {
  return shouldCacheAudio();
}

/** Whether the Cache Storage + fetch APIs needed for the web cache exist. */
function webCacheAvailable(): boolean {
  return (
    Platform.OS === "web" &&
    typeof caches !== "undefined" &&
    typeof fetch !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  );
}

/** Return (and refresh the LRU position of) a resolved object URL, or null. */
function touchObjectUrl(remoteUri: string): string | null {
  const url = webObjectUrls.get(remoteUri);
  if (url == null) return null;
  webObjectUrls.delete(remoteUri);
  webObjectUrls.set(remoteUri, url);
  return url;
}

/** Record an object URL, revoking the oldest entries once over the cap. */
function rememberObjectUrl(remoteUri: string, objectUrl: string): void {
  webObjectUrls.set(remoteUri, objectUrl);
  while (webObjectUrls.size > MAX_WEB_OBJECT_URLS) {
    const oldest = webObjectUrls.keys().next().value;
    if (oldest === undefined) break;
    const stale = webObjectUrls.get(oldest);
    webObjectUrls.delete(oldest);
    if (stale) {
      try {
        URL.revokeObjectURL(stale);
      } catch {
        // Best-effort revoke.
      }
    }
  }
}

/**
 * Synchronous peek at the session object URL for a clip (web only). Lets the
 * player start a replay inside the user's tap gesture without awaiting the cache.
 * Returns null when the clip hasn't been resolved to a local blob yet.
 */
export function peekCachedAudioUri(remoteUri: string): string | null {
  if (Platform.OS !== "web") return null;
  return touchObjectUrl(remoteUri);
}

/**
 * Native disk peek — returns a `file://` URI when the clip is already fully
 * cached, without starting a download. Used so playback can prefer local bytes
 * when present, then fall through to streaming + background cache otherwise.
 */
export async function peekNativeCachedAudioUri(remoteUri: string): Promise<string | null> {
  if (!remoteUri.startsWith("http") || !nativeStoreAvailable()) return null;
  const localUri = localPathFor(remoteUri);
  try {
    const info = fileInfo(localUri);
    if (info.exists && (typeof info.size !== "number" || info.size > 0)) {
      return localUri;
    }
  } catch {
    return null;
  }
  return null;
}

/** A clip's URL, then its GitHub raw mirror when it is a jsDelivr `gh/` file. */
function audioSources(remoteUri: string): string[] {
  return [remoteUri, ...staticJsonMirrorUrls(remoteUri)];
}

/**
 * Try a clip's sources in order until one answers with a success status. jsDelivr
 * answers 403 for files it has not warmed in repos over its size limit. When every
 * source fails, the first source's outcome (response or throw) is the result.
 */
async function firstWorkingSource<T extends { status: number }>(
  remoteUri: string,
  load: (url: string) => Promise<T>,
): Promise<T> {
  let first: { result: T } | { error: unknown } | null = null;
  for (const url of audioSources(remoteUri)) {
    try {
      const result = await load(url);
      if (result.status < 400) return result;
      first ??= { result };
    } catch (error) {
      first ??= { error };
    }
  }
  if (first && "result" in first) return first.result;
  throw first?.error;
}

/** Resolve a remote clip to a local `blob:` object URL, caching the bytes. */
async function resolveWebCachedAudioUri(remoteUri: string): Promise<string> {
  if (!webCacheAvailable()) return remoteUri;

  const existing = touchObjectUrl(remoteUri);
  if (existing) return existing;

  // User opted out of local storage — stream without downloading new bytes.
  if (!isAudioLocalCacheEnabled()) return remoteUri;

  const pending = webInflight.get(remoteUri);
  if (pending) return pending;

  const task = (async () => {
    try {
      const cache = await caches.open(WEB_AUDIO_CACHE);
      let cached = (await cache.match(remoteUri, { ignoreVary: true })) ?? undefined;
      // Opaque cross-origin bodies read back as empty blobs — refetch with CORS.
      if (cached && cached.type === "opaque") cached = undefined;

      if (!cached) {
        const net = await firstWorkingSource(remoteUri, (url) =>
          fetch(url, { mode: "cors", credentials: "omit" }),
        );
        if (!net.ok) {
          reportAudioDownloadFailure(remoteUri, {
            httpStatus: net.status,
            errorMessage: `HTTP ${net.status} for ${remoteUri}`,
          });
          return remoteUri;
        }
        try {
          await cache.put(remoteUri, net.clone());
        } catch {
          // Quota/opaque put failure — still play from the fetched response.
        }
        cached = net;
      }

      const blob = await cached.blob();
      if (blob.size === 0) {
        reportAudioDownloadFailure(remoteUri, {
          errorCode: "empty_payload",
          errorMessage: `Empty audio blob for ${remoteUri}`,
        });
        return remoteUri;
      }
      const objectUrl = URL.createObjectURL(blob);
      rememberObjectUrl(remoteUri, objectUrl);
      return objectUrl;
    } catch (error) {
      reportAudioDownloadFailure(remoteUri, { ...classifyFetchError(error), error });
      return remoteUri;
    } finally {
      webInflight.delete(remoteUri);
    }
  })();

  webInflight.set(remoteUri, task);
  return task;
}

/** Bytes + file count held in the web Cache Storage audio bucket. */
async function getWebAudioCacheInfo(): Promise<{ bytes: number; count: number }> {
  if (!webCacheAvailable()) return { bytes: 0, count: 0 };
  try {
    const cache = await caches.open(WEB_AUDIO_CACHE);
    const requests = await cache.keys();
    let bytes = 0;
    for (const req of requests) {
      const res = await cache.match(req);
      if (!res) continue;
      const len = res.headers.get("content-length");
      if (len) {
        bytes += Number.parseInt(len, 10) || 0;
      } else if (res.type !== "opaque") {
        try {
          bytes += (await res.clone().arrayBuffer()).byteLength;
        } catch {
          // Unreadable — counted, size unknown.
        }
      }
    }
    return { bytes, count: requests.length };
  } catch {
    return { bytes: 0, count: 0 };
  }
}

// ── Native (documents file store) ────────────────────────────────────────────

/** Download one source of a clip to `localUri`; resolves with the HTTP status. */
async function downloadClip(
  url: string,
  localUri: string,
): Promise<{ uri: string; status: number }> {
  const result = await downloadToUri(url, localUri);
  if (result.status !== HTTP_RANGE_NOT_SATISFIABLE) return result;
  // 416: the OS URL cache / a stale partial file made the request resume
  // with a `Range` past the end of the clip (seen on everyayah.com). Drop
  // the partial bytes and refetch the whole file, bypassing caches.
  try {
    deletePath(localUri);
  } catch {
    // Best-effort — the retry overwrites anyway (idempotent).
  }
  return downloadToUri(url, localUri, { "Cache-Control": "no-cache" });
}

/** @internal Test helper — reset in-flight download dedupe state. */
export function clearAudioCacheInflight(): void {
  inflight.clear();
  webInflight.clear();
  cachedFreeDisk = null;
}

/**
 * Resolve a remote audio URI to a locally-cached URI when possible. Downloads on
 * first access; subsequent calls return the cached copy without hitting the
 * network (native: a `file://` path; web: a `blob:` object URL).
 */
export async function resolveCachedAudioUri(remoteUri: string): Promise<string> {
  if (!remoteUri.startsWith("http")) return remoteUri;
  if (Platform.OS === "web") return resolveWebCachedAudioUri(remoteUri);
  if (!nativeStoreAvailable()) return remoteUri;

  const localUri = localPathFor(remoteUri);
  try {
    const info = fileInfo(localUri);
    // Treat empty/partial files as a miss so a failed prior download can't
    // pin the player on a 0-byte clip forever.
    if (info.exists && (typeof info.size !== "number" || info.size > 0)) {
      return localUri;
    }
    if (info.exists) {
      try {
        deletePath(localUri);
      } catch {
        // Best-effort cleanup before re-download.
      }
    }
  } catch {
    return remoteUri;
  }

  // User opted out — don't write new files; stream from the network instead.
  if (!isAudioLocalCacheEnabled()) return remoteUri;

  // Not cached yet: only download when there's disk headroom. When space is low
  // we stream the remote URL instead of writing to an (almost) full device.
  if (!(await hasRoomToCacheNative())) return remoteUri;

  const pending = inflight.get(remoteUri);
  if (pending) return pending;

  const task = (async () => {
    try {
      ensureDirectory(audioCacheDir());
      const result = await firstWorkingSource(remoteUri, (url) => downloadClip(url, localUri));
      if (result.status >= 400) {
        reportAudioDownloadFailure(remoteUri, {
          httpStatus: result.status,
          errorMessage: `HTTP ${result.status} for ${remoteUri}`,
        });
        try {
          deletePath(localUri);
        } catch {
          // Best-effort cleanup of a failed download.
        }
        return remoteUri;
      }
      return result.uri;
    } catch (error) {
      try {
        deletePath(localUri);
      } catch {
        // Best-effort — don't leave a partial clip behind for the next attempt.
      }
      reportAudioDownloadFailure(remoteUri, { ...classifyFetchError(error), error });
      return remoteUri;
    } finally {
      inflight.delete(remoteUri);
    }
  })();

  inflight.set(remoteUri, task);
  return task;
}

/**
 * Prefetch an audio file so a later {@link resolveCachedAudioUri} (or, on web,
 * {@link peekCachedAudioUri}) is served entirely from the local cache with no
 * network round-trip — used to warm upcoming tracks for gapless auto-advance.
 *
 * Native: downloads the clip into the documents store.
 * Web: fully resolves the clip to a `blob:` object URL (not just Cache Storage),
 * so the next play reads it locally — the HTML media element cannot read from
 * Cache Storage on its own, so warming the cache alone would still re-download.
 */
export function prefetchAudioUri(remoteUri: string): void {
  if (!remoteUri.startsWith("http")) return;
  if (!isAudioLocalCacheEnabled()) return;
  if (Platform.OS === "web") {
    if (webCacheAvailable() && !webObjectUrls.has(remoteUri)) {
      void resolveWebCachedAudioUri(remoteUri).catch(() => {});
    }
    return;
  }
  if (!nativeStoreAvailable()) return;
  void resolveCachedAudioUri(remoteUri);
}

/** On-device size + file count of downloaded audio (native files or web cache). */
export async function getAudioCacheInfo(): Promise<{ bytes: number; count: number }> {
  if (Platform.OS === "web") return getWebAudioCacheInfo();
  if (!nativeStoreAvailable()) return { bytes: 0, count: 0 };
  try {
    const dir = audioCacheDir();
    if (!directoryExists(dir)) return { bytes: 0, count: 0 };
    const entries = listDirectory(dir);
    let total = 0;
    for (const entry of entries) {
      // An entry we can't stat reports no size; keep summing the rest.
      if (typeof entry.size === "number") total += entry.size;
    }
    return { bytes: total, count: entries.length };
  } catch {
    return { bytes: 0, count: 0 };
  }
}

/**
 * Total bytes of downloaded audio held on device (native files or web cache).
 */
export async function getAudioCacheSize(): Promise<number> {
  return (await getAudioCacheInfo()).bytes;
}

/**
 * Drop a single clip from the local cache so the next play streams (and can
 * re-download) the remote URL. Used when a cached file/`blob:` fails to decode
 * in the player — otherwise {@link peekNativeCachedAudioUri} keeps handing back
 * the same broken bytes and playback stays stuck on "Buffering…".
 */
export async function invalidateCachedAudioUri(remoteUri: string): Promise<void> {
  if (!remoteUri.startsWith("http")) return;

  inflight.delete(remoteUri);
  webInflight.delete(remoteUri);

  if (Platform.OS === "web") {
    const objectUrl = webObjectUrls.get(remoteUri);
    if (objectUrl) {
      webObjectUrls.delete(remoteUri);
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Best-effort revoke.
      }
    }
    if (webCacheAvailable()) {
      try {
        const cache = await caches.open(WEB_AUDIO_CACHE);
        await cache.delete(remoteUri, { ignoreVary: true });
      } catch {
        // Best-effort — cache entry may already be gone.
      }
    }
    return;
  }

  if (!nativeStoreAvailable()) return;
  try {
    deletePath(localPathFor(remoteUri));
  } catch {
    // Best-effort — nothing to clean up if the file was already gone.
  }
}

/**
 * Delete every cached audio clip (native files or the web Cache Storage bucket).
 * Also drops in-flight download promises and revokes web object URLs so a
 * subsequent play re-downloads/re-resolves cleanly.
 */
export async function clearAudioCache(): Promise<void> {
  inflight.clear();
  webInflight.clear();
  cachedFreeDisk = null;

  if (Platform.OS === "web") {
    for (const url of webObjectUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Best-effort revoke.
      }
    }
    webObjectUrls.clear();
    if (typeof caches !== "undefined") {
      try {
        await caches.delete(WEB_AUDIO_CACHE);
      } catch {
        // Best-effort — nothing to clean up if the bucket was already gone.
      }
    }
    return;
  }

  if (!nativeStoreAvailable()) return;
  try {
    deletePath(audioCacheDir());
  } catch {
    // Best-effort — nothing to clean up if the folder was already gone.
  }
}
