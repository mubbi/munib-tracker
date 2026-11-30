import { createHash } from "node:crypto";

/**
 * SHA-256 hex of a guest device id, exactly as the API stores it in
 * `users.deviceIdHash` (`hashDeviceId` in apps/api/src/auth/auth.service.ts:
 * the trimmed id, UTF-8, hex digest). Every user row has the hash; the API is
 * clearing the legacy plaintext `users.deviceId`, which the admin never reads.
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

/**
 * A stored device-id hash (`push_tokens.deviceId`, `users.deviceIdHash`) in its
 * short form. Anything that isn't a hash is never shown (a plaintext device id
 * is a bearer credential for the guest account).
 */
export function displayStoredDeviceId(value: string | null | undefined): string {
  if (!value || !isDeviceIdHash(value)) return "—";
  return shortDeviceIdHash(value.toLowerCase()) ?? "—";
}

/** What the admin shows for a user's device: the truncated `deviceIdHash` only. */
export function displayDeviceId(user: { deviceIdHash?: string | null }): string {
  return displayStoredDeviceId(user.deviceIdHash);
}
