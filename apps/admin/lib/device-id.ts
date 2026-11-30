import { createHash } from "node:crypto";

/**
 * SHA-256 hex of a guest device id, exactly as the API stores it in
 * `users.deviceIdHash` (`hashDeviceId` in apps/api/src/auth/auth.service.ts:
 * the trimmed id, UTF-8, hex digest). New guests have only the hash; older rows
 * keep the plaintext `deviceId` until they next sign in.
 */
export function hashDeviceId(deviceId: string): string {
  return createHash("sha256").update(deviceId.trim(), "utf8").digest("hex");
}

const DEVICE_ID_HASH_RE = /^[0-9a-f]{64}$/i;

/** True when the search text is itself a stored device-id hash (pasted by support). */
export function isDeviceIdHash(value: string): boolean {
  return DEVICE_ID_HASH_RE.test(value.trim());
}

/** Short display form for a device-id hash, e.g. `sha256:1a2b3c4d…`. */
export function shortDeviceIdHash(hash: string | null | undefined): string | null {
  return hash ? `sha256:${hash.slice(0, 12)}…` : null;
}

/** A stored device id that may be a hash (push tokens, new users) or legacy plaintext. */
export function displayStoredDeviceId(value: string | null | undefined): string {
  if (!value) return "—";
  return isDeviceIdHash(value) ? (shortDeviceIdHash(value.toLowerCase()) ?? "—") : value;
}

/** What the admin shows for a user's device: legacy plaintext, else the truncated hash. */
export function displayDeviceId(user: {
  deviceId?: string | null;
  deviceIdHash?: string | null;
}): string {
  return user.deviceId ?? shortDeviceIdHash(user.deviceIdHash) ?? "—";
}
