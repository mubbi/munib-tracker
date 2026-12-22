import { File } from "expo-file-system";
import { Platform } from "react-native";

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
import {
  classifyFetchError,
  reportOssContentDownloadFailure,
} from "@/lib/report-oss-content-download-failure";
import { staticJsonMirrorUrls } from "@/lib/static-json-fetch";

/**
 * Where the Indo-Pak pack's files live once downloaded (kept as downloaded,
 * never synced or backed up):
 *
 * - native: `<documents>/munib-indopak/<pack key>/<file>`
 * - web: Cache Storage bucket `munib-indopak-v1`, keyed by the file's URL.
 *
 * Files are immutable per pack URL (a pinned tag), so a stored file is served
 * forever and the network is only asked on a miss — jsDelivr first, then the
 * GitHub raw mirror.
 */
export const WEB_INDOPAK_CACHE = "munib-indopak-v1";
const NATIVE_DIR = "munib-indopak/";
const SOURCE_PROVIDER = "qul.tarteel.ai (hosted pack)";
/** QPC V1 page fonts come from the same open mirror as the default V2 fonts. */
const sourceProvider = (url: string) =>
  url.includes("/nuqayah/qpc-fonts") ? "nuqayah/qpc-fonts" : SOURCE_PROVIDER;

/** Short, filesystem-safe key for a pack URL (a new tag gets a new folder). */
export function packKey(baseUrl: string): string {
  let hash = 5381;
  for (let i = 0; i < baseUrl.length; i += 1) {
    hash = ((hash << 5) + hash + baseUrl.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

function nativeFileUri(baseUrl: string, path: string): string | null {
  const docs = documentDirectoryUri();
  return docs ? `${docs}${NATIVE_DIR}${packKey(baseUrl)}/${path}` : null;
}

function webCacheAvailable(): boolean {
  return typeof caches !== "undefined";
}

function candidates(url: string): string[] {
  return [url, ...staticJsonMirrorUrls(url)];
}

/** After every mirror failed (connectivity errors stay out of Sentry — the reporter decides). */
function reportFailure(url: string, path: string, error: unknown): void {
  reportOssContentDownloadFailure({
    contentKind: "indopak_mushaf",
    contentKey: `indopak:${path}`,
    sourceProvider: sourceProvider(url),
    sourceUrl: url,
    ...classifyFetchError(error),
    error,
  });
}

/** "HTTP 404 for …" — the failure classifier reads the status from the message. */
class PackHttpError extends Error {
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.name = "PackHttpError";
  }
}

/**
 * One download per target file at a time: two callers asking for the same file
 * share it, so they never write the same `.part` file at once.
 */
const nativeDownloads = new Map<string, Promise<string>>();

/** Native: the stored file's URI, downloading it first on a miss. */
function ensureNativeFile(baseUrl: string, path: string): Promise<string> {
  const target = nativeFileUri(baseUrl, path);
  if (!target) return Promise.reject(new Error("No documents directory for the Indo-Pak pack"));
  if (fileInfo(target).exists) return Promise.resolve(target);
  const pending = nativeDownloads.get(target);
  if (pending) return pending;
  const task = downloadNativeFile(baseUrl, path, target).finally(() =>
    nativeDownloads.delete(target),
  );
  nativeDownloads.set(target, task);
  return task;
}

/** Downloads beside the final name, then moves it in place: a cut-off download never lands. */
async function downloadNativeFile(baseUrl: string, path: string, target: string): Promise<string> {
  ensureDirectory(target.slice(0, target.lastIndexOf("/") + 1));
  const url = `${baseUrl}/${path}`;
  const partial = `${target}.part`;
  let lastError: unknown;
  for (const candidate of candidates(url)) {
    try {
      const { status } = await downloadToUri(candidate, partial);
      if (status < 200 || status >= 300) throw new PackHttpError(status, candidate);
      await moveFile(partial, target);
      return target;
    } catch (error) {
      lastError = error;
      deletePath(partial);
    }
  }
  reportFailure(url, path, lastError);
  throw lastError;
}

/** Web: the stored response, fetching and storing it first on a miss. */
async function ensureWebResponse(baseUrl: string, path: string): Promise<Response> {
  const url = `${baseUrl}/${path}`;
  const cache = webCacheAvailable() ? await caches.open(WEB_INDOPAK_CACHE) : null;
  const hit = await cache?.match(url, { ignoreVary: true });
  if (hit && hit.type !== "opaque") return hit;
  let lastError: unknown;
  for (const candidate of candidates(url)) {
    try {
      const response = await fetch(candidate);
      if (!response.ok) throw new PackHttpError(response.status, candidate);
      // A full disk (QuotaExceededError) only costs the offline copy, never this read.
      if (cache) await cache.put(url, response.clone()).catch(() => undefined);
      return response;
    } catch (error) {
      lastError = error;
    }
  }
  reportFailure(url, path, lastError);
  throw lastError;
}

/** The stored file's text (downloaded and stored first on a miss). */
async function readStoredText(baseUrl: string, path: string): Promise<string> {
  if (Platform.OS === "web") return (await ensureWebResponse(baseUrl, path)).text();
  return new File(await ensureNativeFile(baseUrl, path)).text();
}

/**
 * Forget one stored pack file (a truncated download, a captive-portal page saved
 * in its place, bytes a font loader rejected), so the next use downloads it again.
 */
export async function dropStoredPackFile(baseUrl: string, path: string): Promise<void> {
  if (Platform.OS === "web") {
    if (webCacheAvailable()) {
      const cache = await caches.open(WEB_INDOPAK_CACHE);
      await cache.delete(`${baseUrl}/${path}`);
    }
    return;
  }
  const uri = nativeFileUri(baseUrl, path);
  if (uri) deletePath(uri);
}

/**
 * A pack text file parsed by `parse` (default: as is), from the device when
 * stored. A file that can't be read or parsed is dropped, so it never sticks
 * (dropping a file that never arrived is a no-op).
 */
export async function readPackText<T = string>(
  baseUrl: string,
  path: string,
  parse: (raw: string) => T = (raw) => raw as T,
): Promise<T> {
  try {
    return parse(await readStoredText(baseUrl, path));
  } catch (error) {
    await dropStoredPackFile(baseUrl, path).catch(() => undefined);
    throw error;
  }
}

/** A pack JSON file, from the device when stored, else downloaded and stored. */
export function readPackJson<T>(baseUrl: string, path: string): Promise<T> {
  return readPackText(baseUrl, path, (raw) => JSON.parse(raw) as T);
}

/**
 * A URI `expo-font` can register the pack's face from: a local file on native,
 * a `blob:` URL of the stored response on web.
 */
export async function packFontUri(baseUrl: string, path: string): Promise<string> {
  if (Platform.OS === "web") {
    const response = await ensureWebResponse(baseUrl, path);
    return URL.createObjectURL(await response.blob());
  }
  return ensureNativeFile(baseUrl, path);
}

/** Bytes under a native directory, nested folders included (unstat-able entries count 0). */
function nativeTreeBytes(dir: string): number {
  let total = 0;
  for (const entry of listDirectory(dir)) {
    if (entry.isDirectory)
      total += nativeTreeBytes(entry.uri.endsWith("/") ? entry.uri : `${entry.uri}/`);
    else total += entry.size ?? 0;
  }
  return total;
}

/**
 * On-device size of every stored pack file (all pack URLs, e.g. an old tag's
 * folder too) — for Settings › Data & storage › Offline data. 0 when unreadable.
 */
export async function storedPackBytes(): Promise<number> {
  try {
    if (Platform.OS === "web") {
      if (!webCacheAvailable()) return 0;
      const cache = await caches.open(WEB_INDOPAK_CACHE);
      let total = 0;
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        if (response && response.type !== "opaque") total += (await response.clone().blob()).size;
      }
      return total;
    }
    const docs = documentDirectoryUri();
    const root = docs ? `${docs}${NATIVE_DIR}` : null;
    if (!root || !directoryExists(root)) return 0;
    return nativeTreeBytes(root);
  } catch {
    return 0;
  }
}

/** Delete every stored pack file; the next use of a script or layout downloads again. */
export async function deleteStoredPack(): Promise<void> {
  if (Platform.OS === "web") {
    if (webCacheAvailable()) await caches.delete(WEB_INDOPAK_CACHE);
    return;
  }
  const docs = documentDirectoryUri();
  if (docs) deletePath(`${docs}${NATIVE_DIR}`);
}
