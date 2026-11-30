import { utf8Encode } from "@/lib/vault/encoding";

/**
 * Shared types of the device key (`device-key.ts`): one AES-256-GCM key per
 * install that never leaves the device, for encrypting local data at rest.
 */

/** A value encrypted with the device key. JSON-safe (base64 strings). */
export interface LocalEnvelope {
  v: 1;
  /** 12-byte IV, base64. */
  iv: string;
  /** Ciphertext || 16-byte GCM tag, base64. */
  ct: string;
}

/**
 * - `ready`: a persistent device key exists.
 * - `absent`: none yet (fresh install, or a backup restored onto another
 *   device / cleared site data). Values sealed before can never be opened.
 * - `session` (web only): IndexedDB can't be used (some private-browsing
 *   modes), so a non-extractable key lives in memory for this page session.
 */
export type DeviceKeyState = "ready" | "absent" | "session";

/**
 * The key can't be used right now (iOS keychain before the first unlock after
 * boot, a failing key store, missing crypto, or — on web in `session` state — a
 * value sealed by the persistent key that this session can't reach). Transient:
 * never "gone for good", so callers must not discard the value or replace it.
 */
export class DeviceKeyUnavailableError extends Error {
  constructor() {
    super("device-key-unavailable");
    this.name = "DeviceKeyUnavailableError";
  }
}

export function isLocalEnvelope(value: unknown): value is LocalEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as LocalEnvelope).v === 1 &&
    typeof (value as LocalEnvelope).iv === "string" &&
    typeof (value as LocalEnvelope).ct === "string"
  );
}

/** AAD: binds a sealed value to its `context` (e.g. its storage key). */
export function deviceKeyAad(context: string): Uint8Array {
  return utf8Encode(`munib-device-key:v1:${context}`);
}

export const DEVICE_KEY_IV_BYTES = 12;
