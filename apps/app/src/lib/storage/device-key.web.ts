import type { WebKeyStore } from "@/lib/vault/crypto.web";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "@/lib/vault/encoding";

import {
  DEVICE_KEY_IV_BYTES,
  type DeviceKeyState,
  DeviceKeyUnavailableError,
  deviceKeyAad,
  isLocalEnvelope,
  type LocalEnvelope,
} from "./device-key-shared";

export {
  type DeviceKeyState,
  DeviceKeyUnavailableError,
  isLocalEnvelope,
  type LocalEnvelope,
} from "./device-key-shared";

/**
 * Web device key, 2026-11-30: a **non-extractable** AES-256-GCM `CryptoKey`
 * persisted in IndexedDB — the vault's own key custody (`lib/vault/crypto.web.ts`:
 * same database, a separate entry so resetting the vault never touches it).
 * Script can use the key but never read its bytes, so a copy of localStorage
 * (or the whole profile on another machine) can't be decrypted without it.
 *
 * IndexedDB unavailable (some private-browsing modes) → `session` state: a
 * non-extractable key kept in memory for this page session, with a console
 * warning. Data stays encrypted at rest; those browsers also discard
 * localStorage when the private session ends, so nothing the browser would
 * keep is lost. A value sealed earlier by the persistent key is then
 * "unavailable" (never "gone"), so nobody discards it.
 *
 * The vault module is imported on first use so its scrypt stays out of the
 * start-up bundle.
 */

const KEY_NAME = "local-device-key";

const loadVaultWeb = () => import("@/lib/vault/crypto.web");

let storeOverride: WebKeyStore | null = null;
let cached: { key: CryptoKey; session: boolean } | null = null;
let keyKnownAbsent = false;
let sessionMode = false;
let warned = false;
let loadingKey: Promise<void> | null = null;
let creatingKey: Promise<CryptoKey> | null = null;

/** Tests: swap IndexedDB for another key store (forgets the cached key). */
export function configureWebDeviceKeyStore(store: WebKeyStore | null): void {
  storeOverride = store;
  resetDeviceKeyCache();
}

/** Tests: forget the in-memory key (a page reload). */
export function resetDeviceKeyCache(): void {
  cached = null;
  keyKnownAbsent = false;
  sessionMode = false;
  loadingKey = null;
  creatingKey = null;
}

async function keyStore(): Promise<WebKeyStore> {
  return storeOverride ?? (await loadVaultWeb()).indexedDbKeyStore;
}

function enterSessionMode(error: unknown): void {
  sessionMode = true;
  if (warned) return;
  warned = true;
  console.warn(
    "[device-key] IndexedDB is unavailable: private data is encrypted with a key kept for this page session only.",
    error,
  );
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new DeviceKeyUnavailableError();
  return s;
}

function randomBytes(length: number): Uint8Array {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) throw new DeviceKeyUnavailableError();
  return c.getRandomValues(new Uint8Array(length));
}

function isCryptoKey(value: unknown): value is CryptoKey {
  return typeof CryptoKey !== "undefined" && value instanceof CryptoKey;
}

function loadKey(): Promise<void> {
  if (cached || keyKnownAbsent || sessionMode) return Promise.resolve();
  if (!loadingKey) {
    const loading = (async () => {
      let stored: unknown;
      try {
        stored = await (await keyStore()).get(KEY_NAME);
      } catch (error) {
        enterSessionMode(error);
        return;
      }
      if (isCryptoKey(stored)) cached = { key: stored, session: false };
      else keyKnownAbsent = true;
    })();
    loadingKey = loading;
    const clear = () => {
      if (loadingKey === loading) loadingKey = null;
    };
    loading.then(clear, clear);
  }
  return loadingKey;
}

async function generateKey(): Promise<CryptoKey> {
  try {
    return await subtle().generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
  } catch {
    throw new DeviceKeyUnavailableError();
  }
}

async function ensureKey(): Promise<CryptoKey> {
  await loadKey();
  if (cached) return cached.key;
  if (!creatingKey) {
    const creating = (async () => {
      const fresh = await generateKey();
      if (!sessionMode) {
        try {
          const store = await keyStore();
          await store.put(KEY_NAME, fresh);
          // Read back: another tab may have created the key at the same time.
          const adopted = await store.get(KEY_NAME);
          if (isCryptoKey(adopted)) {
            cached = { key: adopted, session: false };
            keyKnownAbsent = false;
            return adopted;
          }
          throw new Error("device key did not persist");
        } catch (error) {
          enterSessionMode(error);
        }
      }
      cached = { key: fresh, session: true };
      return fresh;
    })();
    creatingKey = creating;
    const clear = () => {
      if (creatingKey === creating) creatingKey = null;
    };
    creating.then(clear, clear);
  }
  return creatingKey;
}

/** Whether this browser has its key (`session`: IndexedDB unusable, see above). */
export async function getDeviceKeyState(): Promise<DeviceKeyState> {
  await loadKey();
  if (cached) return cached.session ? "session" : "ready";
  return sessionMode ? "session" : "absent";
}

/**
 * Encrypts `plaintext` under the device key (created on first use), bound to
 * `context`. Throws {@link DeviceKeyUnavailableError} without WebCrypto.
 */
export async function encryptLocal(context: string, plaintext: string): Promise<LocalEnvelope> {
  const key = await ensureKey();
  const { gcmEncryptWithKey } = await loadVaultWeb();
  const iv = randomBytes(DEVICE_KEY_IV_BYTES);
  try {
    const ct = await gcmEncryptWithKey(key, iv, utf8Encode(plaintext), deviceKeyAad(context));
    return { v: 1, iv: bytesToBase64(iv), ct: bytesToBase64(ct) };
  } catch {
    throw new DeviceKeyUnavailableError();
  }
}

/**
 * Opens an envelope from {@link encryptLocal} with the same `context`. `null`
 * means it can never be opened here (no key — cleared site data — or it
 * doesn't authenticate): treat the value as absent. Throws
 * {@link DeviceKeyUnavailableError} when that can't be decided (session key).
 */
export async function decryptLocal(context: string, envelope: unknown): Promise<string | null> {
  if (!isLocalEnvelope(envelope)) return null;
  await loadKey();
  const current = cached;
  if (!current) {
    if (sessionMode) throw new DeviceKeyUnavailableError();
    return null;
  }
  const { gcmDecryptWithKey } = await loadVaultWeb();
  try {
    const plain = await gcmDecryptWithKey(
      current.key,
      base64ToBytes(envelope.iv),
      base64ToBytes(envelope.ct),
      deviceKeyAad(context),
    );
    return utf8Decode(plain);
  } catch {
    // A session key can't tell "sealed by the persistent key" from "damaged".
    if (current.session) throw new DeviceKeyUnavailableError();
    return null;
  }
}
