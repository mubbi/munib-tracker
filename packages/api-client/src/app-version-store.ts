/**
 * App version sent with API requests (X-App-Version, X-App-Platform) and
 * version meta read from response headers on every API call (web, iOS, Android).
 */

import { type AppPlatform, normalizeAppPlatform } from "./app-version-platform";
import { APP_VERSION_RESPONSE_HEADERS, getResponseHeader } from "./app-version-response-headers";

export type UpdateRequired = "none" | "soft" | "hard";

export type AppVersionMeta = {
  updateRequired: UpdateRequired;
  latestVersion: string;
  minSoftVersion: string;
  minHardVersion: string;
  message?: string | null;
  storeUrl?: string | null;
};

/** Background poll when logged out (or idle) — same on web, iOS, Android. */
export const APP_VERSION_BACKGROUND_POLL_MS = 30 * 60 * 1000;

let appVersion = "1.0.0";
let appPlatform: AppPlatform = "web";
let versionMetaCallback: ((meta: AppVersionMeta) => void) | null = null;

export function setAppVersionInfo(version: string, platform: string): void {
  appVersion = version?.trim() || "1.0.0";
  appPlatform = normalizeAppPlatform(platform);
}

export function getAppVersionInfo(): { version: string; platform: AppPlatform } {
  return { version: appVersion, platform: appPlatform };
}

/** Attached to every API request; API middleware returns matching response headers. */
export function getAppVersionHeaders(): Record<string, string> {
  return {
    "X-App-Version": appVersion,
    "X-App-Platform": appPlatform,
  };
}

export function setVersionMetaCallback(cb: ((meta: AppVersionMeta) => void) | null): void {
  versionMetaCallback = cb;
}

export function parseVersionMetaFromResponse(response: Response): AppVersionMeta | null {
  const updateRequired = getResponseHeader(
    response,
    APP_VERSION_RESPONSE_HEADERS.updateRequired,
  )?.toLowerCase();
  if (!updateRequired) return null;
  if (updateRequired !== "none" && updateRequired !== "soft" && updateRequired !== "hard") {
    return null;
  }
  const latestVersion =
    getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.latestVersion) ?? "";
  const minSoftVersion =
    getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.minSoftVersion)?.trim() ||
    latestVersion;
  const minHardVersion =
    getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.minHardVersion)?.trim() ||
    latestVersion;
  const message = readUpdateMessage(response);
  const storeUrl = getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.storeUrl);
  return {
    updateRequired: updateRequired as UpdateRequired,
    latestVersion,
    minSoftVersion,
    minHardVersion,
    message: message || null,
    storeUrl: storeUrl || null,
  };
}

/**
 * The update message: the percent-encoded header (any Unicode text) when the
 * API sent one, else the raw header (older API deployments, plain-ASCII text).
 */
function readUpdateMessage(response: Response): string | null {
  const encoded = getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.messageEncoded);
  if (encoded) {
    try {
      const decoded = decodeURIComponent(encoded).trim();
      if (decoded) return decoded;
    } catch {
      // Malformed encoding: fall back to the raw header.
    }
  }
  return getResponseHeader(response, APP_VERSION_RESPONSE_HEADERS.message);
}

export function notifyVersionMetaFromResponse(response: Response): void {
  const cb = versionMetaCallback;
  if (!cb) return;
  const meta = parseVersionMetaFromResponse(response);
  if (meta) cb(meta);
}

function isUpdateRequired(value: unknown): value is UpdateRequired {
  return value === "none" || value === "soft" || value === "hard";
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Runtime shape check for a `GET /version/meta` body (the generated DTO type is
 * only a compile-time promise). `null` unless `updateRequired` is one of
 * none / soft / hard and `latestVersion` is a string; missing min versions fall
 * back to `latestVersion`, like the response-header path.
 */
export function parseAppVersionMeta(body: unknown): AppVersionMeta | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const raw = body as Record<string, unknown>;
  if (!isUpdateRequired(raw.updateRequired) || typeof raw.latestVersion !== "string") return null;
  const latestVersion = raw.latestVersion;
  return {
    updateRequired: raw.updateRequired,
    latestVersion,
    minSoftVersion: optionalText(raw.minSoftVersion) ?? latestVersion,
    minHardVersion: optionalText(raw.minHardVersion) ?? latestVersion,
    message: optionalText(raw.message),
    storeUrl: optionalText(raw.storeUrl),
  };
}

/**
 * Merge version meta from multiple API responses in one session.
 * "none" always wins so upgrading the app clears a stale soft/hard flag from earlier responses.
 */
export function mergeAppVersionMeta(
  prev: AppVersionMeta | null,
  incoming: AppVersionMeta,
): AppVersionMeta {
  if (incoming.updateRequired === "none") return incoming;
  if (!prev || prev.updateRequired === "none") return incoming;
  const rank = (r: UpdateRequired) => (r === "hard" ? 2 : r === "soft" ? 1 : 0);
  if (rank(incoming.updateRequired) > rank(prev.updateRequired)) return incoming;
  if (rank(incoming.updateRequired) < rank(prev.updateRequired)) return prev;
  return incoming;
}
