import { utf8ByteLength as sharedUtf8ByteLength } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { captureAppException } from "@/lib/sentry";
import { noteSyncedStorageWrite } from "@/lib/sync/tracking-changes";

import {
  isDeviceSealedKey,
  openStoredValue,
  runSealedIo,
  SEALED_VALUE_UNREADABLE,
  sealForStorage,
} from "./device-seal";
import { isPromptSyncKey, isUserDataKey } from "./keys";

/**
 * Offline-first persistence built on AsyncStorage. AsyncStorage is already a
 * dependency, works on iOS/Android/Web, and needs no native rebuild — so the
 * whole data layer stays cross-platform without adding expo-sqlite.
 *
 * Android SQLite CursorWindow cannot read a single row larger than ~1–2 MB.
 * Large content caches must use {@link storageShardKey} (one value per entry)
 * rather than one growing JSON blob. {@link readJSON} drops rows that are
 * already too big so getItem does not fail on every launch.
 */

/**
 * Stay under Android's CursorWindow (~1–2 MB, UTF-8). JS string length is
 * UTF-16, so we measure `TextEncoder` bytes before writing cache values.
 */
export const MAX_SAFE_ASYNC_STORAGE_VALUE_BYTES = 1_000_000;

/** Suffix {@link readJSON} uses to quarantine an unparseable value (see `quarantineCorrupt`). */
export const CORRUPT_KEY_SUFFIX = "__corrupt";

/** Keys that threw CursorWindow (or similar) and could not be deleted this session. */
const unreadableKeys = new Set<string>();

/** Bases whose legacy monolith has been split (or confirmed absent) this session. */
const migratedShardBases = new Set<string>();

export function isOversizedRowError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Row too big to fit into CursorWindow/i.test(message);
}

/** Native `TextEncoder` when present (fast on MB-sized cache rows), else the shared JS count. */
function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value).length;
  }
  return sharedUtf8ByteLength(value);
}

/** Best-effort quarantine so a corrupt value is not silently treated as "empty". */
async function quarantineCorrupt(key: string, raw: string, error: unknown): Promise<void> {
  captureAppException(error, {
    tags: { area: "async-storage", key },
    extra: { rawLength: raw.length },
  });
  try {
    await AsyncStorage.setItem(`${key}${CORRUPT_KEY_SUFFIX}`, raw);
    await AsyncStorage.removeItem(key);
  } catch {
    // Quarantine is best-effort; callers still get the fallback.
  }
}

/**
 * Delete a row that AsyncStorage can no longer read. removeItem usually works
 * without loading the value; if it doesn't, overwrite with a tiny payload.
 */
async function dropUnreadableKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
    unreadableKeys.delete(key);
    return;
  } catch {
    // Fall through to overwrite.
  }
  try {
    await AsyncStorage.setItem(key, "null");
    unreadableKeys.delete(key);
  } catch {
    unreadableKeys.add(key);
  }
}

/** Thrown by a strict read ({@link readJSONStrict}) when storage could not return the value. */
export class StorageReadError extends Error {
  constructor(
    readonly key: string,
    readonly reason: unknown,
  ) {
    super(`Could not read ${key} from storage`);
    this.name = "StorageReadError";
  }
}

/**
 * Reads and parses `key`. A device-sealed key (`device-seal.ts`) comes back
 * opened; one this device can't open reads as `fallback`.
 *
 * A storage read that fails also reads as `fallback`. An oversized row
 * (CursorWindow) of a cache / device-local key is dropped so later reads stop
 * failing; a `userData` key ({@link isUserDataKey}) is never dropped.
 * Read-modify-write callers must use {@link readJSONStrict} (as
 * {@link updateJSON} does) so a failed read can't be written back as the
 * fallback over the real value.
 */
export async function readJSON<T>(key: string, fallback: T): Promise<T> {
  return readJSONWith(key, fallback, false);
}

/**
 * {@link readJSON} for read-modify-write: a missing key still reads as
 * `fallback`, but a storage read that fails throws {@link StorageReadError}
 * instead, so the caller's write never replaces data it could not see. (A
 * value that isn't JSON is still quarantined under `${key}__corrupt` and read
 * as `fallback`: the original is kept there.)
 */
export async function readJSONStrict<T>(
  key: string,
  fallback: T,
  options?: StrictReadOptions,
): Promise<T> {
  return readJSONWith(key, fallback, true, options);
}

/** Options of {@link readJSONStrict}. */
export interface StrictReadOptions {
  /**
   * A device-sealed value whose private fields can't be opened right now
   * throws instead of reading without them: for a caller that moves the value
   * to another key (`db/month-shards.ts`), where the old blob can't follow.
   */
  requirePrivateFields?: boolean;
}

function readJSONWith<T>(
  key: string,
  fallback: T,
  strict: boolean,
  options?: StrictReadOptions,
): Promise<T> {
  if (isDeviceSealedKey(key)) {
    return runSealedIo(key, () => readStoredJSON(key, fallback, true, strict, options));
  }
  return readStoredJSON(key, fallback, false, strict, options);
}

async function readStoredJSON<T>(
  key: string,
  fallback: T,
  sealed: boolean,
  strict: boolean,
  options?: StrictReadOptions,
): Promise<T> {
  if (unreadableKeys.has(key)) {
    if (strict) throw new StorageReadError(key, new Error("unreadable row"));
    return fallback;
  }
  let parsed: unknown;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return fallback;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      await quarantineCorrupt(key, raw, error);
      return fallback;
    }
  } catch (error) {
    captureAppException(error, { tags: { area: "async-storage", key, phase: "getItem" } });
    // The user's own data is never deleted because it could not be read.
    const protectedKey = isUserDataKey(key);
    if (isOversizedRowError(error) && !protectedKey) {
      await dropUnreadableKey(key);
    }
    if (strict && (protectedKey || unreadableKeys.has(key) || !isOversizedRowError(error))) {
      throw new StorageReadError(key, error);
    }
    return fallback;
  }
  if (!sealed) return parsed as T;
  const opened = await openStoredValue(key, parsed, options);
  return opened === SEALED_VALUE_UNREADABLE ? fallback : (opened as T);
}

/**
 * `setItem` of `value` as JSON. A device-sealed key is sealed first, queued per
 * key so writes still land in call order.
 */
function storeJSON(key: string, value: unknown): Promise<void> {
  if (!isDeviceSealedKey(key)) return AsyncStorage.setItem(key, JSON.stringify(value));
  return runSealedIo(key, async () => AsyncStorage.setItem(key, await sealForStorage(key, value)));
}

/** Options of {@link writeJSON}. */
export interface WriteOptions {
  /**
   * The write is cloud sync storing merged remote data, not a local edit: it
   * raises no sync signal, is not counted by {@link localWriteCount} and is not
   * passed through a {@link setWriteRebase} function.
   */
  fromSync?: boolean;
}

/** Local (non-sync) writes per key this session, see {@link localWriteCount}. */
const localWrites = new Map<string, number>();
const writeRebases = new Map<string, (value: unknown) => unknown>();

/**
 * How many local writes `key` has received this session. Cloud sync reads it
 * before and after a merge: a change means a writer slipped in between its read
 * and its write, and the merge is redone on the newer value.
 */
export function localWriteCount(key: string): number {
  return localWrites.get(key) ?? 0;
}

/**
 * While cloud sync has put merged remote data on disk that a store has not
 * reloaded yet, the store's next whole-value write would erase it. `rebase`
 * (set by sync, cleared once the store reloads) maps what such a writer is
 * about to store onto what should be stored: its own change applied on top of
 * the merged value. It must be synchronous, so the read of "what is on disk"
 * and the write cannot be separated by another writer.
 */
export function setWriteRebase(key: string, rebase: ((value: unknown) => unknown) | null): void {
  if (rebase) writeRebases.set(key, rebase);
  else writeRebases.delete(key);
}

export async function writeJSON<T>(key: string, value: T, options?: WriteOptions): Promise<void> {
  if (options?.fromSync) {
    await storeJSON(key, value);
    return;
  }
  localWrites.set(key, localWriteCount(key) + 1);
  const rebase = writeRebases.get(key);
  await storeJSON(key, rebase ? rebase(value) : value);
  noteWrite(key);
}

/**
 * Persist JSON only when the UTF-8 payload fits in a CursorWindow-safe row.
 * Returns false when skipped so callers can keep a session cache without
 * poisoning AsyncStorage.
 */
export async function writeJSONIfSafe<T>(key: string, value: T): Promise<boolean> {
  const raw = JSON.stringify(value);
  if (utf8ByteLength(raw) > MAX_SAFE_ASYNC_STORAGE_VALUE_BYTES) {
    return false;
  }
  await (isDeviceSealedKey(key) ? storeJSON(key, value) : AsyncStorage.setItem(key, raw));
  noteWrite(key);
  return true;
}

/** Tells cloud sync a synced key changed locally (debounced push, see `PROMPT_SYNC_KEYS`). */
function noteWrite(key: string): void {
  if (isPromptSyncKey(key)) noteSyncedStorageWrite(key);
}

export async function removeKey(key: string): Promise<void> {
  unreadableKeys.delete(key);
  localWrites.set(key, localWriteCount(key) + 1);
  writeRebases.delete(key);
  await (isDeviceSealedKey(key)
    ? runSealedIo(key, () => AsyncStorage.removeItem(key))
    : AsyncStorage.removeItem(key));
  noteWrite(key);
}

/** Shard id for a value stored under `${baseKey}/${encodeURIComponent(id)}`. */
export function storageShardKey(baseKey: string, id: string): string {
  return `${baseKey}/${encodeURIComponent(id)}`;
}

/**
 * Per-key write serialization. AsyncStorage read-modify-write (read → mutate →
 * write) is not atomic, so two callers mutating the same key concurrently — e.g.
 * the sync engine applying a remote record while the user taps a prayer — can
 * read the same snapshot and clobber each other's change (a lost update). A
 * per-key promise chain forces every mutation of a given key to run one at a
 * time, regardless of which module triggered it.
 */
const writeChains = new Map<string, Promise<unknown>>();

export function withKeyLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = writeChains.get(key) ?? Promise.resolve();
  const run = prev.then(task, task);
  // Keep the chain alive but swallow settlement so one failed write can't wedge
  // the key for every subsequent caller.
  writeChains.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * `baseKey`, every `${baseKey}/…` shard, and the quarantined `__corrupt` copy of
 * either — so reset / account deletion can't leave a copy of user data behind.
 */
export async function listKeyTree(baseKey: string): Promise<string[]> {
  const keys = await AsyncStorage.getAllKeys();
  const prefix = `${baseKey}/`;
  const corrupt = `${baseKey}${CORRUPT_KEY_SUFFIX}`;
  return keys.filter((key) => key === baseKey || key === corrupt || key.startsWith(prefix));
}

/**
 * Removes `baseKey` and every `${baseKey}/…` shard. Safe for unsharded keys
 * (only the exact key matches).
 */
export async function removeKeyTree(baseKey: string): Promise<void> {
  await withKeyLock(baseKey, async () => {
    migratedShardBases.delete(baseKey);
    unreadableKeys.delete(baseKey);
    const keys = await listKeyTree(baseKey);
    if (keys.length === 0) return;
    for (const key of keys) unreadableKeys.delete(key);
    // A sealed key's queued write must land before the remove, not after it
    // (each sealed row — e.g. a month of prayer logs — has its own queue).
    const sealed = keys.filter((key) => isDeviceSealedKey(key));
    const plain = keys.filter((key) => !isDeviceSealedKey(key));
    await Promise.all([
      plain.length > 0 ? AsyncStorage.removeMany(plain) : undefined,
      ...sealed.map((key) => runSealedIo(key, () => AsyncStorage.removeItem(key))),
    ]);
  });
}

/** Sum of UTF-16 string lengths of `baseKey` and its shards (approx. on-device size). */
export async function byteSizeOfKeyTree(baseKey: string): Promise<number> {
  const keys = await listKeyTree(baseKey);
  let bytes = 0;
  for (const key of keys) {
    if (unreadableKeys.has(key)) continue;
    try {
      const raw = await AsyncStorage.getItem(key);
      bytes += raw?.length ?? 0;
    } catch (error) {
      captureAppException(error, { tags: { area: "async-storage", key, phase: "getItem" } });
      if (isOversizedRowError(error) && !isUserDataKey(key)) {
        await dropUnreadableKey(key);
      }
    }
  }
  return bytes;
}

/**
 * Split a legacy `Record<id, value>` blob at `baseKey` into per-id shards, then
 * delete the blob. Unreadable (CursorWindow) blobs are dropped. Idempotent.
 */
export async function migrateMonolithToShards(baseKey: string): Promise<void> {
  if (migratedShardBases.has(baseKey)) return;
  await withKeyLock(baseKey, async () => {
    if (migratedShardBases.has(baseKey)) return;
    if (unreadableKeys.has(baseKey)) {
      await dropUnreadableKey(baseKey);
      migratedShardBases.add(baseKey);
      return;
    }
    let raw: string | null;
    try {
      raw = await AsyncStorage.getItem(baseKey);
    } catch (error) {
      captureAppException(error, {
        tags: { area: "async-storage", key: baseKey, phase: "getItem" },
      });
      if (isOversizedRowError(error)) {
        await dropUnreadableKey(baseKey);
      }
      migratedShardBases.add(baseKey);
      return;
    }
    if (raw == null) {
      migratedShardBases.add(baseKey);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
          // The monolith just loaded, so each entry already fits CursorWindow.
          // `writeJSONIfSafe` is for *new* writes; using it here would skip a
          // 1.2 MB hadith book then delete the only readable copy.
          await writeJSON(storageShardKey(baseKey, id), value);
        }
      }
      await AsyncStorage.removeItem(baseKey);
    } catch (error) {
      captureAppException(error, {
        tags: { area: "async-storage", key: baseKey, phase: "migrate" },
      });
      await dropUnreadableKey(baseKey);
    }
    migratedShardBases.add(baseKey);
  });
}

/**
 * Atomic read-modify-write for a single AsyncStorage key. The updater receives
 * the current value (or `fallback` when absent) and returns the next value to
 * persist. Serialized per key via {@link withKeyLock}, so concurrent callers
 * can never lose a write. Prefer this over manual readJSON/writeJSON pairs.
 */
export async function updateJSON<T>(
  key: string,
  fallback: T,
  updater: (current: T) => T | Promise<T>,
): Promise<T> {
  return withKeyLock(key, async () => {
    // Strict: a value storage failed to return is never replaced by `fallback`.
    const current = await readJSONStrict<T>(key, fallback);
    const next = await updater(current);
    await writeJSON(key, next);
    return next;
  });
}

/**
 * A collection stored as a single `Record<string, T>` under one AsyncStorage
 * key. Suitable for the modest data volumes of a personal worship tracker.
 */
export class KeyedCollection<T> {
  constructor(private readonly storageKey: string) {}

  async getMap(): Promise<Record<string, T>> {
    return readJSON<Record<string, T>>(this.storageKey, {});
  }

  async getAll(): Promise<T[]> {
    return Object.values(await this.getMap());
  }

  async get(id: string): Promise<T | undefined> {
    return (await this.getMap())[id];
  }

  async upsert(id: string, value: T): Promise<T> {
    await updateJSON<Record<string, T>>(this.storageKey, {}, (map) => {
      map[id] = value;
      return map;
    });
    return value;
  }

  async remove(id: string): Promise<void> {
    await updateJSON<Record<string, T>>(this.storageKey, {}, (map) => {
      delete map[id];
      return map;
    });
  }

  /**
   * Atomically applies `mutate` to the whole collection map under the key lock.
   * Use for conditional writes (e.g. last-write-wins guards) that must read and
   * write the collection without another caller interleaving in between.
   */
  async mutate(mutate: (map: Record<string, T>) => void): Promise<void> {
    await updateJSON<Record<string, T>>(this.storageKey, {}, (map) => {
      mutate(map);
      return map;
    });
  }

  async clear(): Promise<void> {
    await removeKey(this.storageKey);
  }
}
