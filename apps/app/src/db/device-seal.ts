import AsyncStorage from "@react-native-async-storage/async-storage";

import { captureAppException } from "@/lib/sentry";
import {
  DeviceKeyUnavailableError,
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
} from "@/lib/storage/device-key";

import { DB_KEYS, monthShardBase } from "./keys";

export { DeviceKeyUnavailableError } from "@/lib/storage/device-key";

/**
 * Device seal (D53 / D46, 2026-11-30): the D46 private stores and the local
 * vault material are encrypted at rest with the device key
 * (`lib/storage/device-key.ts`), which never leaves this device. An OS backup
 * (Android Auto Backup / iCloud / Finder), or a copy of the browser's
 * localStorage, carries them only as ciphertext nobody can open.
 *
 * - The device key is expo-secure-store `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`
 *   on iOS / Android / TV and a non-extractable WebCrypto key in IndexedDB on
 *   web. AES-256-GCM; the storage key is the AAD, so a blob can't be moved to
 *   another key.
 * - `store.ts` routes every read and write of a {@link SEALED_KEYS} key through
 *   here; repositories, mirrors and sync keep seeing plaintext values.
 * - Whole-value keys are stored as `{ "__munibDeviceSealed": envelope }`.
 *   Field keys keep their worship data in plaintext and move only the private
 *   fields into that property (preferences' excused reason, each prayer log's
 *   excused reason, the vault sync inbox).
 * - A blob this device can't open (a backup restored onto a new phone, cleared
 *   site data, a lost key) reads as empty and is deleted by the start-up pass,
 *   {@link sealPrivateStoresAtRest}. Vault sync brings the data back after
 *   sign-in and unlock.
 * - "Can't open it right now" ({@link DeviceKeyUnavailableError}: a locked
 *   keychain, or web without IndexedDB) is never "empty": nothing is discarded
 *   and a whole store fails to read instead of reading as empty.
 */

/** Property that holds the sealed envelope inside a stored value. */
export const DEVICE_SEAL_PROPERTY = "__munibDeviceSealed";

type SealSpec =
  /** The whole value is private. */
  | { kind: "whole" }
  /** Only these top-level fields are private. */
  | { kind: "fields"; fields: readonly string[] }
  /** A `Record<id, entry>` whose entries each carry one private field. */
  | { kind: "entryField"; field: string };

/**
 * Every AsyncStorage key sealed at rest. D46 private stores (the sources of
 * `PRIVATE_VAULT_MIRRORS`) plus the local vault material. The vault documents
 * themselves are already ciphertext and the data key is in SecureStore / IndexedDB.
 */
const SEALED_KEYS: ReadonlyMap<string, SealSpec> = new Map<string, SealSpec>([
  // excusedMirror: the active excused period…
  [DB_KEYS.userPreferences, { kind: "fields", fields: ["activeExcusedReason"] }],
  // …and the reason on each excused prayer log (`isExcused` stays plaintext worship data).
  [DB_KEYS.prayerLogs, { kind: "entryField", field: "excusedReason" }],
  // khushuMirror
  [DB_KEYS.khushuJournal, { kind: "whole" }],
  // fastingDebtMirror
  [DB_KEYS.fastingDayClaims, { kind: "whole" }],
  // Vault: the passphrase / recovery-wrapped data key…
  [DB_KEYS.vaultKeyring, { kind: "whole" }],
  // …the mirrors' last agreed fingerprints (plaintext private content)…
  [DB_KEYS.vaultMirrorBase, { kind: "whole" }],
  // …and pulled records parked until unlock (may hold a keyring).
  [DB_KEYS.vaultSyncState, { kind: "fields", fields: ["inbox"] }],
]);

/** The keys sealed at rest, for docs and tests. */
export const DEVICE_SEALED_KEYS: readonly string[] = [...SEALED_KEYS.keys()];

/**
 * The seal spec of `key`: its own, or for a month row of a month-sharded
 * history (`db/keys.ts` `MONTH_SHARDED_KEYS`, e.g. the prayer logs) its base
 * key's. Each row is sealed on its own, with its own key as the AAD.
 */
function specFor(key: string): SealSpec | undefined {
  const own = SEALED_KEYS.get(key);
  if (own) return own;
  const base = monthShardBase(key);
  return base ? SEALED_KEYS.get(base) : undefined;
}

export function isDeviceSealedKey(key: string): boolean {
  return specFor(key) !== undefined;
}

const config = {
  // Jest runs with sealing off (thousands of suites write these keys); the
  // device-seal suites switch it on with an in-memory key store.
  enabled: process.env.NODE_ENV !== "test",
};

/** Tests: switch sealing on/off (also clears the per-key I/O queues). */
export function configureDeviceSeal(next: { enabled: boolean }): void {
  config.enabled = next.enabled;
  ioChains.clear();
}

/** Returned for a sealed value this device can't open (see {@link openStoredValue}). */
export const SEALED_VALUE_UNREADABLE: unique symbol = Symbol("device-seal-unreadable");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasSeal(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && DEVICE_SEAL_PROPERTY in value;
}

async function sealPayload(storageKey: string, payload: unknown) {
  return encryptLocal(storageKey, JSON.stringify(payload));
}

/**
 * Decrypts `envelope`; {@link SEALED_VALUE_UNREADABLE} when it can never be
 * opened here. Throws {@link DeviceKeyUnavailableError} when that can't be
 * decided right now.
 */
async function openPayload(storageKey: string, envelope: unknown): Promise<unknown> {
  const plain = await decryptLocal(storageKey, envelope);
  if (plain == null) return SEALED_VALUE_UNREADABLE;
  try {
    return JSON.parse(plain) as unknown;
  } catch {
    return SEALED_VALUE_UNREADABLE;
  }
}

// ── Split / join ────────────────────────────────────────────────────────────

/** `value` without its private part, and the private part (undefined = nothing private). */
function split(spec: SealSpec, value: unknown): { plain: unknown; secret: unknown } {
  if (spec.kind === "whole") {
    return value == null
      ? { plain: value, secret: undefined }
      : { plain: undefined, secret: value };
  }
  if (!isRecord(value)) return { plain: value, secret: undefined };
  const plain: Record<string, unknown> = { ...value };
  delete plain[DEVICE_SEAL_PROPERTY];
  const secret: Record<string, unknown> = {};
  let any = false;
  if (spec.kind === "fields") {
    for (const field of spec.fields) {
      if (plain[field] === undefined) continue;
      secret[field] = plain[field];
      delete plain[field];
      any = true;
    }
  } else {
    for (const [id, entry] of Object.entries(plain)) {
      if (!isRecord(entry) || entry[spec.field] === undefined) continue;
      secret[id] = entry[spec.field];
      const { [spec.field]: _private, ...rest } = entry;
      plain[id] = rest;
      any = true;
    }
  }
  return { plain, secret: any ? secret : undefined };
}

/** Puts an opened private part back. A plaintext value already present wins. */
function merge(spec: SealSpec, plain: Record<string, unknown>, secret: unknown): void {
  if (!isRecord(secret)) return;
  if (spec.kind === "fields") {
    for (const field of spec.fields) {
      if (plain[field] === undefined && secret[field] !== undefined) plain[field] = secret[field];
    }
  } else if (spec.kind === "entryField") {
    for (const [id, privateValue] of Object.entries(secret)) {
      const entry = plain[id];
      if (isRecord(entry) && entry[spec.field] === undefined) entry[spec.field] = privateValue;
    }
  }
}

// ── store.ts hooks ──────────────────────────────────────────────────────────

const ioChains = new Map<string, Promise<unknown>>();

/**
 * Runs sealed-key storage I/O one at a time per key, in call order. Sealing is
 * async, so without this a later write (or remove) could reach AsyncStorage
 * before an earlier one that was still encrypting. Callers enqueue
 * synchronously, so the order is the order of the calls.
 */
export function runSealedIo<T>(storageKey: string, task: () => Promise<T>): Promise<T> {
  const prev = ioChains.get(storageKey) ?? Promise.resolve();
  const run = prev.then(task, task);
  ioChains.set(
    storageKey,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * Opens a parsed stored value of a sealed key. Plaintext values (not yet
 * sealed) pass through. A whole value that can't be opened is
 * {@link SEALED_VALUE_UNREADABLE}; a field value then loses only its private
 * fields. Throws {@link DeviceKeyUnavailableError} for a whole value while
 * the key can't be read right now (never "empty": a writer could then replace
 * the real data).
 */
export async function openStoredValue(
  storageKey: string,
  parsed: unknown,
  options?: {
    /**
     * Throw {@link DeviceKeyUnavailableError} for a field value too, instead
     * of returning it without its private part: for a caller that moves the
     * value to another key (a write there can't carry the old blob over).
     */
    requirePrivateFields?: boolean;
  },
): Promise<unknown> {
  const spec = specFor(storageKey);
  if (!spec || !hasSeal(parsed)) return parsed;
  const { [DEVICE_SEAL_PROPERTY]: envelope, ...plain } = parsed;
  if (spec.kind === "whole") return openPayload(storageKey, envelope);
  let opened: unknown;
  try {
    opened = await openPayload(storageKey, envelope);
  } catch (error) {
    // Field keys keep working without their private part (the excused reason
    // is missing until the key is readable); a write then carries the blob over.
    if (error instanceof DeviceKeyUnavailableError && !options?.requirePrivateFields) return plain;
    throw error;
  }
  if (opened !== SEALED_VALUE_UNREADABLE) merge(spec, plain, opened);
  return plain;
}

/**
 * The string to store for `value` under a sealed key: the private part
 * encrypted. With sealing off it is plain `JSON.stringify`. Throws
 * {@link DeviceKeyUnavailableError} when there is private data and the key
 * can't be read or created right now. Run inside {@link runSealedIo}.
 */
export async function sealForStorage(storageKey: string, value: unknown): Promise<string> {
  const spec = specFor(storageKey);
  if (!spec || !config.enabled) return JSON.stringify(value);
  const { plain, secret } = split(spec, value);
  if (secret !== undefined) {
    // Web without IndexedDB seals with a key for this page session only: never
    // over a blob of the persistent key it can't open (that data isn't gone).
    if ((await getDeviceKeyState()) === "session") {
      const current = await readStoredRaw(storageKey);
      if (hasSeal(current)) await decryptLocal(storageKey, current[DEVICE_SEAL_PROPERTY]);
    }
    const envelope = await sealPayload(storageKey, secret);
    return JSON.stringify(
      spec.kind === "whole"
        ? { [DEVICE_SEAL_PROPERTY]: envelope }
        : { ...(plain as Record<string, unknown>), [DEVICE_SEAL_PROPERTY]: envelope },
    );
  }
  if (spec.kind !== "whole" && isRecord(plain)) {
    // No private part in `value`. If the old blob opens (or never will), the
    // writer saw what it held, so dropping it is what it asked for. If it
    // can't be opened right now the writer never saw it: keep the blob.
    const current = await readStoredRaw(storageKey);
    if (hasSeal(current) && !(await blobOpensOrIsGone(storageKey, current))) {
      return JSON.stringify({ ...plain, [DEVICE_SEAL_PROPERTY]: current[DEVICE_SEAL_PROPERTY] });
    }
  }
  return JSON.stringify(plain);
}

/** False only when the stored blob can't be opened right now (transient). */
async function blobOpensOrIsGone(
  storageKey: string,
  stored: Record<string, unknown>,
): Promise<boolean> {
  try {
    await decryptLocal(storageKey, stored[DEVICE_SEAL_PROPERTY]);
    return true;
  } catch (error) {
    if (error instanceof DeviceKeyUnavailableError) return false;
    throw error;
  }
}

/** The stored value when it holds a sealed blob (null otherwise — no parse needed). */
async function readStoredRaw(storageKey: string): Promise<unknown> {
  const raw = await AsyncStorage.getItem(storageKey);
  if (raw == null || !raw.includes(DEVICE_SEAL_PROPERTY)) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

// ── Start-up pass ───────────────────────────────────────────────────────────

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",")}}`;
}

export type SealAtRestOutcome = "sealed" | "unchanged" | "discarded" | "unavailable" | "failed";

/**
 * One key: seal a plaintext value in place, or delete a blob this device can't
 * open. Crash-safe: the sealed string is opened again and compared with the
 * plaintext before one `setItem` replaces the row (a single SQLite / file
 * write), so an interrupted pass leaves the readable plaintext and the next
 * launch simply runs again. Idempotent: a sealed value that opens is left alone.
 */
async function sealKeyAtRest(storageKey: string, spec: SealSpec): Promise<SealAtRestOutcome> {
  const raw = await AsyncStorage.getItem(storageKey);
  if (raw == null) return "unchanged";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return "unchanged"; // `readJSON` quarantines it on the next read
  }
  if (hasSeal(parsed)) {
    if ((await openPayload(storageKey, parsed[DEVICE_SEAL_PROPERTY])) !== SEALED_VALUE_UNREADABLE) {
      return "unchanged";
    }
    // Sealed with a key this device doesn't have (a backup restored onto a new
    // phone, or a lost key): unreadable for good — drop it.
    if (spec.kind === "whole") {
      await AsyncStorage.removeItem(storageKey);
    } else {
      const { [DEVICE_SEAL_PROPERTY]: _unreadable, ...plain } = parsed;
      await AsyncStorage.setItem(storageKey, JSON.stringify(plain));
    }
    return "discarded";
  }
  if (split(spec, parsed).secret === undefined) return "unchanged";
  const sealed = await sealForStorage(storageKey, parsed);
  const reopened = await openStoredValue(storageKey, JSON.parse(sealed) as unknown);
  if (stableStringify(reopened) !== stableStringify(parsed)) {
    throw new Error("device-seal-verify-mismatch");
  }
  await AsyncStorage.setItem(storageKey, sealed);
  return "sealed";
}

/** Every sealed key with its spec, plus the month rows of the sealed month-sharded keys. */
async function sealedKeysOnDisk(): Promise<[string, SealSpec][]> {
  const entries: [string, SealSpec][] = [...SEALED_KEYS];
  const stored = await AsyncStorage.getAllKeys();
  for (const key of stored) {
    const base = monthShardBase(key);
    const spec = base ? SEALED_KEYS.get(base) : undefined;
    if (spec) entries.push([key, spec]);
  }
  return entries;
}

/**
 * Start-up pass (after `runMigrations`): seals every plaintext private value
 * and deletes blobs this device can't open. Never throws. Returns the keys
 * whose blob was discarded, so the caller can ask sync for a full pull.
 */
export async function sealPrivateStoresAtRest(): Promise<{
  outcomes: Record<string, SealAtRestOutcome>;
  discarded: string[];
}> {
  const outcomes: Record<string, SealAtRestOutcome> = {};
  const discarded: string[] = [];
  if (!config.enabled) return { outcomes, discarded };
  for (const [storageKey, spec] of await sealedKeysOnDisk()) {
    let outcome: SealAtRestOutcome;
    try {
      outcome = await runSealedIo(storageKey, () => sealKeyAtRest(storageKey, spec));
    } catch (error) {
      if (error instanceof DeviceKeyUnavailableError) {
        outcome = "unavailable";
      } else {
        captureAppException(error, {
          tags: { area: "device-seal", phase: "seal-at-rest", key: storageKey },
        });
        outcome = "failed";
      }
    }
    outcomes[storageKey] = outcome;
    if (outcome === "discarded") discarded.push(storageKey);
  }
  return { outcomes, discarded };
}
