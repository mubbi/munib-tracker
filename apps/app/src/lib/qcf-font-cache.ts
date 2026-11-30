import * as Font from "expo-font";
import { Platform } from "react-native";

import {
  QCF_BSML_FONT_FAMILY,
  qcfBsmlFontRemoteUrl,
  qcfPageFontFamily,
  qcfPageFontRemoteUrl,
} from "@/lib/arabic-fonts";
import {
  deletePath,
  directoryExists,
  documentDirectoryUri,
  downloadToUri,
  ensureDirectory,
  fileInfo,
  listDirectory,
  moveFile,
} from "@/lib/native-file-store";
import { reportOssContentDownloadFailure } from "@/lib/report-oss-content-download-failure";
import { staticJsonMirrorUrls } from "@/lib/static-json-fetch";

const QCF_SOURCE_PROVIDER = "nuqayah/qpc-fonts";

function reportQcfFontFailure(input: {
  page?: number;
  sourceUrl: string;
  contentKey: string;
  httpStatus?: number;
  errorCode?: "http_error" | "network_error" | "download_failed" | "empty_payload";
  errorMessage: string;
  error?: unknown;
}): void {
  reportOssContentDownloadFailure({
    contentKind: "qcf_font",
    contentKey: input.contentKey,
    sourceProvider: QCF_SOURCE_PROVIDER,
    sourceUrl: input.sourceUrl,
    contentMeta: {
      page: input.page,
      decisionId: "NF-mushaf",
    },
    errorCode: input.errorCode ?? (input.httpStatus != null ? "http_error" : "download_failed"),
    errorMessage: input.errorMessage,
    httpStatus: input.httpStatus,
    error: input.error,
  });
}

/**
 * On-demand cache for QCF V2 per-page mushaf fonts (~350 KB each, 604 pages).
 * Fonts download on first mushaf-page view and replay from local storage afterward.
 *
 * Native: persistent files under app documents (`munib-qcf-fonts/`).
 * Web: Cache Storage bucket `munib-qcf-fonts-v1` + in-session `blob:` URLs for
 * `expo-font` (same pattern as {@link resolveCachedAudioUri} in audio-cache.ts).
 */

/** Same `<documents>/munib-qcf-fonts/` folder older (legacy-API) builds wrote to. */
function qcfFontCacheDir(): string {
  return `${documentDirectoryUri() ?? ""}munib-qcf-fonts/`;
}
const WEB_QCF_FONT_CACHE = "munib-qcf-fonts-v1";

/** How many mushaf page fonts to register ahead of the current page (mirrors audio prefetch). */
const QCF_FONT_PREFETCH_AHEAD = 2;
/** One page behind for Previous / RTL back navigation. */
const QCF_FONT_PREFETCH_BEHIND = 1;
/** Max registered QCF page fonts in memory — unload outside the reader window. */
const QCF_FONT_RUNTIME_MAX = 8;
const QCF_PAGE_COUNT = 604;

const inflight = new Map<number, Promise<string>>();
const webInflight = new Map<number, Promise<string>>();
const webObjectUrls = new Map<number, string>();
const loadedPages = new Set<number>();
const fontLoadInflight = new Map<number, Promise<void>>();
/** Last reader page we prefetched bytes for — skips duplicate warm calls. */
let warmedAnchorPage: number | null = null;
const webRegisteredFamilies = new Set<string>();
let bsmlLoaded = false;
let bsmlLoadInflight: Promise<void> | null = null;
let bsmlUriInflight: Promise<string> | null = null;
let webBsmlObjectUrl: string | null = null;

export function isQcfPageFontLoaded(page: number): boolean {
  return loadedPages.has(page);
}

export function isQcfBsmlFontLoaded(): boolean {
  return bsmlLoaded;
}

/** True when the page font (and optional basmala font) is registered for rendering. */
export function isMushafPageFontReady(page: number, needsBsml: boolean): boolean {
  return isQcfPageFontLoaded(page) && (!needsBsml || isQcfBsmlFontLoaded());
}

function nativeStoreAvailable(): boolean {
  return Platform.OS !== "web" && Boolean(documentDirectoryUri());
}

function localPathFor(page: number): string {
  const fileName = qcfPageFontRemoteUrl(page).split("/").pop();
  return `${qcfFontCacheDir()}${fileName}`;
}

/**
 * jsDelivr occasionally drops a request (cold MISS on a large repo, connection
 * resets while several page fonts warm at once). Each source gets a quick
 * retry, then GitHub raw serves the same file at the same ref.
 */
const QCF_RETRY_DELAYS_MS = [0, 600] as const;

function qcfFontSources(remoteUri: string): string[] {
  return [remoteUri, ...staticJsonMirrorUrls(remoteUri)];
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A transient failure worth retrying on the same host (vs. 403/404 → try the mirror). */
function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * How long one source may take before the next source is tried — a blackholed
 * jsDelivr would otherwise hang the mushaf page forever and the GitHub raw
 * mirror would never run (MOB-Q-6). Web: until the response headers; native:
 * the whole download (`downloadQcfSource`).
 */
export const QCF_FETCH_TIMEOUT_MS = 15_000;

class QcfFontTimeoutError extends Error {
  constructor(url: string) {
    super(`QCF font request timed out after ${QCF_FETCH_TIMEOUT_MS} ms: ${url}`);
    this.name = "QcfFontTimeoutError";
  }
}

/** `fetch` that gives up (and aborts) when no response arrives in time. */
async function fetchQcfSource(url: string): Promise<Response> {
  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced, not only aborted, so a transport that ignores the signal can't hang us.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new QcfFontTimeoutError(url));
    }, QCF_FETCH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      fetch(url, {
        mode: "cors",
        credentials: "omit",
        ...(controller ? { signal: controller.signal } : {}),
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a QCF font with retries and the GitHub raw mirror. Resolves with the
 * first OK response, else the last non-OK one; throws the last network error
 * when no source answered at all. A source that times out is not retried — the
 * mirror is tried next.
 */
async function fetchQcfFont(remoteUri: string): Promise<Response> {
  let lastResponse: Response | undefined;
  let lastError: unknown;
  for (const url of qcfFontSources(remoteUri)) {
    for (const delay of QCF_RETRY_DELAYS_MS) {
      if (delay > 0) await wait(delay);
      try {
        const response = await fetchQcfSource(url);
        if (response.ok) return response;
        lastResponse = response;
        if (!retryableStatus(response.status)) break;
      } catch (error) {
        lastError = error;
        if (error instanceof QcfFontTimeoutError) break;
      }
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError ?? new Error(`QCF font unavailable: ${remoteUri}`);
}

/** Per-attempt temp files, so an abandoned (timed-out) download never lands on `localUri`. */
let partCounter = 0;

/** Best-effort delete; a missing file is fine. */
function discardFile(uri: string): void {
  try {
    deletePath(uri);
  } catch {
    /* already gone */
  }
}

/**
 * One native download attempt, given up after {@link QCF_FETCH_TIMEOUT_MS} like the
 * web fetch. `File.downloadFileAsync` has no abort, so the download is raced: it
 * writes to its own temp file, which only replaces `localUri` when it finishes in
 * time; a late finish (or failure) just deletes that temp file — never a partial
 * or stale font at `localUri`.
 */
async function downloadQcfSource(
  url: string,
  localUri: string,
): Promise<{ uri: string; status: number }> {
  partCounter += 1;
  const partUri = `${localUri}.part-${partCounter}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const download = downloadToUri(url, partUri);
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new QcfFontTimeoutError(url));
    }, QCF_FETCH_TIMEOUT_MS);
  });
  // Whatever the abandoned download does later, its temp file goes.
  download.then(
    () => {
      if (timedOut) discardFile(partUri);
    },
    () => discardFile(partUri),
  );
  try {
    const result = await Promise.race([download, timeout]);
    if (result.status < 200 || result.status >= 300) {
      discardFile(partUri);
      return { uri: localUri, status: result.status };
    }
    discardFile(localUri);
    await moveFile(partUri, localUri);
    return { uri: localUri, status: result.status };
  } catch (error) {
    if (!timedOut) discardFile(partUri);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Native twin of {@link fetchQcfFont}: download into `localUri`, retrying + mirror. */
async function downloadQcfFont(
  remoteUri: string,
  localUri: string,
): Promise<{ uri: string; status: number }> {
  let last: { uri: string; status: number } | undefined;
  let lastError: unknown;
  for (const url of qcfFontSources(remoteUri)) {
    for (const delay of QCF_RETRY_DELAYS_MS) {
      if (delay > 0) await wait(delay);
      try {
        const result = await downloadQcfSource(url, localUri);
        if (result.status >= 200 && result.status < 300) return result;
        last = result;
        if (!retryableStatus(result.status)) break;
      } catch (error) {
        lastError = error;
        // A source that hangs is not retried: the mirror is tried next (as on web).
        if (error instanceof QcfFontTimeoutError) break;
      }
    }
  }
  if (last) return last;
  throw lastError ?? new Error(`QCF font unavailable: ${remoteUri}`);
}

function webCacheAvailable(): boolean {
  return (
    Platform.OS === "web" &&
    typeof caches !== "undefined" &&
    typeof fetch !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  );
}

async function resolveWebCachedQcfFontUri(page: number): Promise<string> {
  const remoteUri = qcfPageFontRemoteUrl(page);
  if (!webCacheAvailable()) return remoteUri;

  const existing = webObjectUrls.get(page);
  if (existing) return existing;

  const pending = webInflight.get(page);
  if (pending) return pending;

  const task = (async () => {
    try {
      const cache = await caches.open(WEB_QCF_FONT_CACHE);
      let cached = (await cache.match(remoteUri, { ignoreVary: true })) ?? undefined;
      if (cached && cached.type === "opaque") cached = undefined;

      if (!cached) {
        const net = await fetchQcfFont(remoteUri);
        if (!net.ok) {
          reportQcfFontFailure({
            page,
            sourceUrl: remoteUri,
            contentKey: `qcf_font:page:${page}`,
            httpStatus: net.status,
            errorMessage: `HTTP ${net.status} for ${remoteUri}`,
          });
          return remoteUri;
        }
        try {
          await cache.put(remoteUri, net.clone());
        } catch {
          // Quota or opaque put failure — still register from the fetched response.
        }
        cached = net;
      }

      const blob = await cached.blob();
      if (blob.size === 0) {
        reportQcfFontFailure({
          page,
          sourceUrl: remoteUri,
          contentKey: `qcf_font:page:${page}`,
          errorCode: "empty_payload",
          errorMessage: `Empty QCF font blob for page ${page}`,
        });
        return remoteUri;
      }
      const objectUrl = URL.createObjectURL(blob);
      webObjectUrls.set(page, objectUrl);
      return objectUrl;
    } catch (error) {
      reportQcfFontFailure({
        page,
        sourceUrl: remoteUri,
        contentKey: `qcf_font:page:${page}`,
        errorCode: "network_error",
        errorMessage: error instanceof Error ? error.message : String(error),
        error,
      });
      return remoteUri;
    } finally {
      webInflight.delete(page);
    }
  })();

  webInflight.set(page, task);
  return task;
}

/** Resolve a mushaf page font to a locally cached URI when possible. */
export async function resolveCachedQcfFontUri(page: number): Promise<string> {
  if (Platform.OS === "web") return resolveWebCachedQcfFontUri(page);
  if (!nativeStoreAvailable()) return qcfPageFontRemoteUrl(page);

  const localUri = localPathFor(page);
  try {
    const info = fileInfo(localUri);
    if (info.exists) return localUri;
  } catch {
    return qcfPageFontRemoteUrl(page);
  }

  const pending = inflight.get(page);
  if (pending) return pending;

  const remoteUri = qcfPageFontRemoteUrl(page);
  const task = (async () => {
    try {
      ensureDirectory(qcfFontCacheDir());
      const result = await downloadQcfFont(remoteUri, localUri);
      if (result.status < 200 || result.status >= 300) {
        reportQcfFontFailure({
          page,
          sourceUrl: remoteUri,
          contentKey: `qcf_font:page:${page}`,
          httpStatus: result.status,
          errorMessage: `HTTP ${result.status} for ${remoteUri}`,
        });
        return remoteUri;
      }
      return result.uri;
    } catch (error) {
      reportQcfFontFailure({
        page,
        sourceUrl: remoteUri,
        contentKey: `qcf_font:page:${page}`,
        errorMessage: error instanceof Error ? error.message : String(error),
        error,
      });
      return remoteUri;
    } finally {
      inflight.delete(page);
    }
  })();

  inflight.set(page, task);
  return task;
}

/** Resolve the shared basmala font to a locally cached URI when possible. */
async function resolveCachedQcfBsmlFontUri(): Promise<string> {
  const remoteUri = qcfBsmlFontRemoteUrl();
  if (Platform.OS === "web") {
    if (!webCacheAvailable()) return remoteUri;
    if (webBsmlObjectUrl) return webBsmlObjectUrl;
    if (bsmlUriInflight) return bsmlUriInflight;

    bsmlUriInflight = (async () => {
      try {
        const cache = await caches.open(WEB_QCF_FONT_CACHE);
        let cached = (await cache.match(remoteUri, { ignoreVary: true })) ?? undefined;
        if (cached && cached.type === "opaque") cached = undefined;
        if (!cached) {
          const net = await fetchQcfFont(remoteUri);
          if (!net.ok) {
            reportQcfFontFailure({
              sourceUrl: remoteUri,
              contentKey: "qcf_font:bsml",
              httpStatus: net.status,
              errorMessage: `HTTP ${net.status} for ${remoteUri}`,
            });
            return remoteUri;
          }
          try {
            await cache.put(remoteUri, net.clone());
          } catch {
            // Quota or opaque put failure.
          }
          cached = net;
        }
        const blob = await cached.blob();
        if (blob.size === 0) {
          reportQcfFontFailure({
            sourceUrl: remoteUri,
            contentKey: "qcf_font:bsml",
            errorCode: "empty_payload",
            errorMessage: "Empty QCF basmala font blob",
          });
          return remoteUri;
        }
        webBsmlObjectUrl = URL.createObjectURL(blob);
        return webBsmlObjectUrl;
      } catch (error) {
        reportQcfFontFailure({
          sourceUrl: remoteUri,
          contentKey: "qcf_font:bsml",
          errorCode: "network_error",
          errorMessage: error instanceof Error ? error.message : String(error),
          error,
        });
        return remoteUri;
      } finally {
        bsmlUriInflight = null;
      }
    })();
    return bsmlUriInflight;
  }

  if (!nativeStoreAvailable()) return remoteUri;
  const localUri = `${qcfFontCacheDir()}QCF2BSML.ttf`;
  try {
    const info = fileInfo(localUri);
    if (info.exists) return localUri;
  } catch {
    return remoteUri;
  }

  if (bsmlUriInflight) return bsmlUriInflight;
  bsmlUriInflight = (async () => {
    try {
      ensureDirectory(qcfFontCacheDir());
      const result = await downloadQcfFont(remoteUri, localUri);
      if (result.status < 200 || result.status >= 300) {
        reportQcfFontFailure({
          sourceUrl: remoteUri,
          contentKey: "qcf_font:bsml",
          httpStatus: result.status,
          errorMessage: `HTTP ${result.status} for ${remoteUri}`,
        });
        return remoteUri;
      }
      return result.uri;
    } catch (error) {
      reportQcfFontFailure({
        sourceUrl: remoteUri,
        contentKey: "qcf_font:bsml",
        errorMessage: error instanceof Error ? error.message : String(error),
        error,
      });
      return remoteUri;
    } finally {
      bsmlUriInflight = null;
    }
  })();
  return bsmlUriInflight;
}

/**
 * Register a QCF family with the runtime. On web uses the CSS FontFace API so
 * icon fonts are not torn down by expo-font's global loader (avoids toolbar FOUT).
 */
async function registerQcfFontFamily(family: string, uri: string): Promise<void> {
  if (
    Platform.OS === "web" &&
    typeof FontFace !== "undefined" &&
    typeof document !== "undefined" &&
    !webRegisteredFamilies.has(family)
  ) {
    // No expo-font fallback here: if FontFace could not load these bytes,
    // expo-font can't either, and it could still resolve — the page would then
    // be marked ready and paint QCF code points as empty boxes.
    const face = new FontFace(family, `url("${uri}")`);
    const loaded = await face.load();
    document.fonts.add(loaded);
    webRegisteredFamilies.add(family);
    return;
  }
  await Font.loadAsync({ [family]: uri });
  if (Platform.OS === "web") webRegisteredFamilies.add(family);
}

/** Download (if needed), register with expo-font, and mark the basmala font ready. */
export async function loadQcfBsmlFont(): Promise<void> {
  if (bsmlLoaded) return;
  if (bsmlLoadInflight) return bsmlLoadInflight;

  bsmlLoadInflight = resolveCachedQcfBsmlFontUri()
    .then((uri) => registerQcfFontFamily(QCF_BSML_FONT_FAMILY, uri))
    .then(() => {
      bsmlLoaded = true;
      bsmlLoadInflight = null;
    })
    .catch((error: unknown) => {
      bsmlLoadInflight = null;
      console.warn("[mushaf] failed to load QCF basmala font", error);
      throw error;
    });
  return bsmlLoadInflight;
}

/** Warm the byte cache for a mushaf page font (no expo-font registration). */
export function prefetchQcfFont(page: number): void {
  if (page < 1 || page > QCF_PAGE_COUNT) return;
  void resolveCachedQcfFontUri(page).catch(() => {});
}

function isValidQcfPage(page: number): boolean {
  return page >= 1 && page <= QCF_PAGE_COUNT;
}

/**
 * Byte-cache mushaf fonts around the reader anchor (no expo-font registration).
 * Registration happens in {@link ensureMushafPageFonts} before a page turn so
 * `Font.loadAsync` never runs over visible chrome mid-read.
 */
export function warmQcfFontsAround(anchorPage: number): void {
  if (!isValidQcfPage(anchorPage)) return;
  if (warmedAnchorPage === anchorPage) return;
  warmedAnchorPage = anchorPage;

  for (let offset = -QCF_FONT_PREFETCH_BEHIND; offset <= QCF_FONT_PREFETCH_AHEAD; offset++) {
    prefetchQcfFont(anchorPage + offset);
  }
}

/** Register the page font (+ basmala when needed). Resolves immediately if already loaded. */
export async function ensureMushafPageFonts(page: number, needsBsml: boolean): Promise<void> {
  const loads: Promise<void>[] = [loadQcfPageFont(page)];
  if (needsBsml) loads.push(loadQcfBsmlFont());
  await Promise.all(loads);
}

/** Unload registered page fonts that fall outside a window around `anchorPage`. */
async function trimLoadedQcfFonts(anchorPage: number): Promise<void> {
  if (loadedPages.size <= QCF_FONT_RUNTIME_MAX) return;
  const keep = new Set<number>();
  for (
    let p = anchorPage - QCF_FONT_PREFETCH_BEHIND;
    p <= anchorPage + QCF_FONT_PREFETCH_AHEAD;
    p++
  ) {
    if (p >= 1 && p <= QCF_PAGE_COUNT) keep.add(p);
  }
  const victims = [...loadedPages]
    .filter((p) => !keep.has(p))
    .sort((a, b) => Math.abs(b - anchorPage) - Math.abs(a - anchorPage));
  while (loadedPages.size > QCF_FONT_RUNTIME_MAX && victims.length > 0) {
    const page = victims.shift();
    if (page == null) break;
    loadedPages.delete(page);
    webRegisteredFamilies.delete(qcfPageFontFamily(page));
    await Font.unloadAsync(qcfPageFontFamily(page)).catch(() => undefined);
  }
}

/** Download (if needed), register with expo-font, and mark a page font ready for rendering. */
export async function loadQcfPageFont(page: number): Promise<void> {
  if (loadedPages.has(page)) return;
  const pending = fontLoadInflight.get(page);
  if (pending) return pending;

  const family = qcfPageFontFamily(page);
  const task = resolveCachedQcfFontUri(page)
    .then((uri) => registerQcfFontFamily(family, uri))
    .then(async () => {
      loadedPages.add(page);
      fontLoadInflight.delete(page);
      prefetchQcfFont(page + QCF_FONT_PREFETCH_AHEAD + 1);
      await trimLoadedQcfFonts(page);
    })
    .catch((error: unknown) => {
      fontLoadInflight.delete(page);
      console.warn(`[mushaf] failed to load QCF page font ${family}`, error);
      throw error;
    });

  fontLoadInflight.set(page, task);
  return task;
}

/** Drop in-memory QCF registrations so the next mushaf view re-fetches/reloads fonts. */
export async function resetQcfFontRuntime(): Promise<void> {
  const pages = [...loadedPages];
  const hadBsml = bsmlLoaded;
  loadedPages.clear();
  fontLoadInflight.clear();
  warmedAnchorPage = null;
  webRegisteredFamilies.clear();
  bsmlLoaded = false;
  bsmlLoadInflight = null;
  const unloads = pages.map((p) => Font.unloadAsync(qcfPageFontFamily(p)).catch(() => undefined));
  if (hadBsml) {
    unloads.push(Font.unloadAsync(QCF_BSML_FONT_FAMILY).catch(() => undefined));
  }
  await Promise.all(unloads);
}

async function getWebQcfFontCacheInfo(): Promise<{ bytes: number; count: number }> {
  if (!webCacheAvailable()) return { bytes: 0, count: 0 };
  try {
    const cache = await caches.open(WEB_QCF_FONT_CACHE);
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

/** On-device size + file count of cached mushaf page fonts. */
export async function getQcfFontCacheInfo(): Promise<{ bytes: number; count: number }> {
  if (Platform.OS === "web") return getWebQcfFontCacheInfo();
  if (!nativeStoreAvailable()) return { bytes: 0, count: 0 };
  try {
    const dir = qcfFontCacheDir();
    if (!directoryExists(dir)) return { bytes: 0, count: 0 };
    const entries = listDirectory(dir);
    let total = 0;
    for (const entry of entries) {
      // An entry we can't stat reports no size; skip it.
      if (typeof entry.size === "number") total += entry.size;
    }
    return { bytes: total, count: entries.length };
  } catch {
    return { bytes: 0, count: 0 };
  }
}

/** Delete every cached mushaf page font (native files or web cache bucket). */
export async function clearQcfFontCache(): Promise<void> {
  await resetQcfFontRuntime();
  inflight.clear();
  webInflight.clear();

  if (Platform.OS === "web") {
    for (const url of webObjectUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Best-effort revoke.
      }
    }
    webObjectUrls.clear();
    if (webBsmlObjectUrl) {
      try {
        URL.revokeObjectURL(webBsmlObjectUrl);
      } catch {
        // Best-effort revoke.
      }
      webBsmlObjectUrl = null;
    }
    if (typeof caches !== "undefined") {
      try {
        await caches.delete(WEB_QCF_FONT_CACHE);
      } catch {
        // Best-effort.
      }
    }
    return;
  }

  if (!nativeStoreAvailable()) return;
  try {
    deletePath(qcfFontCacheDir());
  } catch {
    // Best-effort.
  }
}
