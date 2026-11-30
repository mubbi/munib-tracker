import * as SecureStore from "expo-secure-store";

import { captureAppException } from "@/lib/sentry";
import { isSecureStoreAccessDeniedError } from "@/lib/storage/safe-secure-store";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "@/lib/vault/encoding";
import { VaultError } from "@/lib/vault/errors";
import type { VaultCryptoBackend } from "@/lib/vault/types";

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
 * Native device key (iOS / Android / tvOS / Android TV), 2026-11-30.
 *
 * 32 random bytes in expo-secure-store with
 * `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: never migrated to another device and
 * never in an OS backup, yet readable by background work once the phone has
 * been unlocked after boot. AES-256-GCM is the vault's backend
 * (`react-native-quick-crypto`), required on first use so app start-up and the
 * Jest preload of `@/db` don't load it.
 */

/** SecureStore entry of the device key (base64 of 32 bytes). */
export const DEVICE_KEY_SECURE_KEY = "munib_tracker_device_seal_key_v1";

const KEY_BYTES = 32;

/** Where the key bytes live (SecureStore; tests pass an in-memory one). */
export interface DeviceKeySecretStore {
  /** The stored key (base64) or null. Throws {@link DeviceKeyUnavailableError} when it can't tell. */
  get(): Promise<string | null>;
  /** Stores the key. Throws {@link DeviceKeyUnavailableError} when it can't. */
  set(value: string): Promise<void>;
}

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const secureStoreSecretStore: DeviceKeySecretStore = {
  async get() {
    try {
      return await SecureStore.getItemAsync(DEVICE_KEY_SECURE_KEY, SECURE_OPTIONS);
    } catch (error) {
      if (!isSecureStoreAccessDeniedError(error)) {
        captureAppException(error, { tags: { area: "device-key", phase: "get" } });
      }
      throw new DeviceKeyUnavailableError();
    }
  },
  async set(value) {
    try {
      await SecureStore.setItemAsync(DEVICE_KEY_SECURE_KEY, value, SECURE_OPTIONS);
    } catch (error) {
      if (!isSecureStoreAccessDeniedError(error)) {
        captureAppException(error, { tags: { area: "device-key", phase: "set" } });
      }
      throw new DeviceKeyUnavailableError();
    }
  },
};

let secretStore: DeviceKeySecretStore = secureStoreSecretStore;
let cachedKey: Uint8Array | null = null;
let keyKnownAbsent = false;
let loadingKey: Promise<Uint8Array | null> | null = null;
let creatingKey: Promise<Uint8Array> | null = null;

/** Tests: swap the key store (forgets the cached key). */
export function configureDeviceKeyStore(store: DeviceKeySecretStore): void {
  secretStore = store;
  resetDeviceKeyCache();
}

/** Tests: forget the in-memory key (a "new launch"). */
export function resetDeviceKeyCache(): void {
  cachedKey = null;
  keyKnownAbsent = false;
  loadingKey = null;
  creatingKey = null;
}

function vaultCrypto(): VaultCryptoBackend {
  return (require("@/lib/vault/crypto") as typeof import("@/lib/vault/crypto")).vaultCrypto;
}

/** quick-crypto that can't load is transient, never "unreadable". */
function rethrowIfUnavailable(error: unknown): void {
  if (error instanceof DeviceKeyUnavailableError) throw error;
  if (error instanceof VaultError && error.code === "vault-unavailable") {
    throw new DeviceKeyUnavailableError();
  }
}

function randomBytes(length: number): Uint8Array {
  try {
    return vaultCrypto().randomBytes(length);
  } catch (error) {
    rethrowIfUnavailable(error);
    throw error;
  }
}

function decodeKey(stored: string | null): Uint8Array | null {
  if (!stored) return null;
  try {
    const bytes = base64ToBytes(stored);
    return bytes.length === KEY_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function loadKey(): Promise<Uint8Array | null> {
  if (cachedKey) return Promise.resolve(cachedKey);
  if (keyKnownAbsent) return Promise.resolve(null);
  if (!loadingKey) {
    const loading = secretStore.get().then((stored) => {
      const key = decodeKey(stored);
      if (key) cachedKey = key;
      else keyKnownAbsent = true;
      return key;
    });
    loadingKey = loading;
    const clear = () => {
      if (loadingKey === loading) loadingKey = null;
    };
    loading.then(clear, clear);
  }
  return loadingKey;
}

async function ensureKey(): Promise<Uint8Array> {
  const existing = await loadKey();
  if (existing) return existing;
  if (!creatingKey) {
    const store = secretStore;
    const creating = (async () => {
      const encoded = bytesToBase64(randomBytes(KEY_BYTES));
      await store.set(encoded);
      // Read back before first use: a value sealed with a key that didn't
      // persist would be unreadable on the next launch.
      const adopted = decodeKey(await store.get());
      if (!adopted) throw new DeviceKeyUnavailableError();
      cachedKey = adopted;
      keyKnownAbsent = false;
      return adopted;
    })();
    creatingKey = creating;
    const clear = () => {
      if (creatingKey === creating) creatingKey = null;
    };
    creating.then(clear, clear);
  }
  return creatingKey;
}

/** Whether this device has its key. Throws {@link DeviceKeyUnavailableError} when it can't tell. */
export async function getDeviceKeyState(): Promise<DeviceKeyState> {
  return (await loadKey()) ? "ready" : "absent";
}

/**
 * Encrypts `plaintext` under the device key (created on first use), bound to
 * `context`. Throws {@link DeviceKeyUnavailableError} when the key can't be read
 * or created right now.
 */
export async function encryptLocal(context: string, plaintext: string): Promise<LocalEnvelope> {
  const key = await ensureKey();
  const iv = randomBytes(DEVICE_KEY_IV_BYTES);
  try {
    const ct = await vaultCrypto().aesGcmEncrypt(
      key,
      iv,
      utf8Encode(plaintext),
      deviceKeyAad(context),
    );
    return { v: 1, iv: bytesToBase64(iv), ct: bytesToBase64(ct) };
  } catch (error) {
    rethrowIfUnavailable(error);
    throw error;
  }
}

/**
 * Opens an envelope from {@link encryptLocal} with the same `context`. `null`
 * means it can never be opened on this device (no key — a restored backup or a
 * fresh install — or it doesn't authenticate): treat the value as absent.
 * Throws {@link DeviceKeyUnavailableError} when that can't be decided right now.
 */
export async function decryptLocal(context: string, envelope: unknown): Promise<string | null> {
  if (!isLocalEnvelope(envelope)) return null;
  const key = await loadKey();
  if (!key) return null;
  try {
    const plain = await vaultCrypto().aesGcmDecrypt(
      key,
      base64ToBytes(envelope.iv),
      base64ToBytes(envelope.ct),
      deviceKeyAad(context),
    );
    return utf8Decode(plain);
  } catch (error) {
    rethrowIfUnavailable(error);
    return null;
  }
}
