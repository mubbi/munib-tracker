/**
 * Device key: one AES-256-GCM key per install that never leaves the device,
 * for encrypting local data at rest (`encryptLocal` / `decryptLocal`).
 *
 * Type anchor for the platform modules. Metro resolves `device-key.native.ts`
 * (iOS/Android/TV: expo-secure-store `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` +
 * the vault's quick-crypto AES-GCM) or `device-key.web.ts` (a non-extractable
 * WebCrypto key in IndexedDB, the vault's key custody) before this file;
 * `tsc` and Jest see the native module. Both export the same API, checked by
 * `device-key.web.test.ts`.
 */
export {
  configureDeviceKeyStore,
  DEVICE_KEY_SECURE_KEY,
  type DeviceKeySecretStore,
  type DeviceKeyState,
  DeviceKeyUnavailableError,
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
  isLocalEnvelope,
  type LocalEnvelope,
  resetDeviceKeyCache,
} from "./device-key.native";
