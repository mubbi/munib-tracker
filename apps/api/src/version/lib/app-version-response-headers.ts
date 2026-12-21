import { validateHeaderValue } from "node:http";
import type { Response } from "express";
import type { VersionMetaResponseDto } from "../dto/version.dto";

/** Request headers the client sends. */
export const APP_VERSION_REQUEST_HEADERS = {
  version: "x-app-version",
  platform: "x-app-platform",
} as const;

/** Response headers on every /api/v1 request when X-App-Version is present. */
export const APP_VERSION_RESPONSE_HEADERS = {
  updateRequired: "x-app-update-required",
  latestVersion: "x-app-latest-version",
  minSoftVersion: "x-app-min-soft-version",
  minHardVersion: "x-app-min-hard-version",
  /** Raw message - only when it is a valid header value (older builds read this one). */
  message: "x-app-update-message",
  /**
   * `encodeURIComponent(message)`, always sent with a message. Header values
   * cannot carry most Unicode (Urdu, Arabic, "…"), so current clients prefer it.
   */
  messageEncoded: "x-app-update-message-encoded",
  storeUrl: "x-app-store-url",
} as const;

/** Must be listed in CORS `exposedHeaders` so browsers can read them on cross-origin fetch. */
export const APP_VERSION_CORS_EXPOSED_HEADERS = Object.values(APP_VERSION_RESPONSE_HEADERS);

/**
 * Sets one header if `value` is a legal header value. Node's `setHeader` throws
 * on characters outside latin-1 and on control characters; each header is set
 * on its own so one unsendable value never drops the others.
 */
function trySetHeader(res: Response, name: string, value: string): void {
  try {
    validateHeaderValue(name, value);
    res.setHeader(name, value);
  } catch {
    // Unsendable value: leave this header out.
  }
}

export function setAppVersionResponseHeaders(res: Response, meta: VersionMetaResponseDto): void {
  trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.updateRequired, meta.updateRequired);
  trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.latestVersion, meta.latestVersion);
  trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.minSoftVersion, meta.minSoftVersion);
  trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.minHardVersion, meta.minHardVersion);
  if (meta.message) {
    trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.message, meta.message);
    trySetHeader(
      res,
      APP_VERSION_RESPONSE_HEADERS.messageEncoded,
      encodeURIComponent(meta.message),
    );
  }
  if (meta.storeUrl) {
    trySetHeader(res, APP_VERSION_RESPONSE_HEADERS.storeUrl, meta.storeUrl);
  }
}
