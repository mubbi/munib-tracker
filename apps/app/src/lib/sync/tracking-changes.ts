/**
 * Local tracking-change signal (Salah logs, qaza, zikr counts, blob stores …)
 * for cloud sync. `db/store` raises it after every write to a
 * `PROMPT_SYNC_KEYS` key; the tracker store also raises it per mutation.
 *
 * Tracking writes land in AsyncStorage with a fresh `updatedAt`, which `runSync`
 * already includes in its delta push — but `runSync` otherwise only runs on
 * sign-in, foreground (rate-limited) or "Sync now". The auth provider listens
 * here to push soon after the user records something (debounced, so a burst of
 * tasbeeh taps becomes one sync) and to flush before the app is backgrounded,
 * so another device sees the counts without waiting for a later foreground.
 *
 * Kept dependency-free so stores can emit without importing auth / network code.
 */

type Listener = () => void;

const listeners = new Set<Listener>();
let version = 0;
let syncedVersion = 0;
/** >0 while every storage-write signal is muted (a tracked write, or an unscoped sync block). */
let muteAllDepth = 0;
/** Storage keys sync is writing right now (key → nesting depth): only their signals are muted. */
const mutedKeys = new Map<string, number>();

/** `key` or, for a `${base}/…` shard, its base key is being written by sync. */
function isMutedKey(key: string): boolean {
  if (mutedKeys.has(key)) return true;
  const slash = key.lastIndexOf("/");
  return slash > 0 && mutedKeys.has(key.slice(0, slash));
}

/** Record that tracking data changed locally (call after the write is persisted). */
export function markTrackingChanged(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/**
 * The synced storage key `key` was written (called by `db/store`). Ignored for
 * the keys a running {@link withStorageChangesSuppressed} block names, so
 * applying pulled records never schedules another sync (no ping-pong).
 */
export function noteSyncedStorageWrite(key?: string): void {
  if (muteAllDepth > 0) return;
  if (key !== undefined && isMutedKey(key)) return;
  markTrackingChanged();
}

/**
 * Runs `task` with the storage-write signals of `keys` ignored: the keys sync
 * itself writes while it applies remote data or refreshes stores. A local edit
 * of any other key made meanwhile still raises its signal, so it is pushed
 * promptly instead of waiting for the next foreground sync. Without `keys`
 * every storage-write signal is ignored (a full local wipe). Explicit
 * {@link markTrackingChanged} calls always count.
 */
export async function withStorageChangesSuppressed<T>(
  task: () => Promise<T>,
  keys?: readonly string[],
): Promise<T> {
  if (!keys) {
    muteAllDepth += 1;
    try {
      return await task();
    } finally {
      muteAllDepth -= 1;
    }
  }
  for (const key of keys) mutedKeys.set(key, (mutedKeys.get(key) ?? 0) + 1);
  try {
    return await task();
  } finally {
    for (const key of keys) {
      const depth = (mutedKeys.get(key) ?? 1) - 1;
      if (depth > 0) mutedKeys.set(key, depth);
      else mutedKeys.delete(key);
    }
  }
}

/**
 * Runs a local write `task` with storage-write signals muted, then raises one
 * change when it succeeds — one signal per mutation, never swallowed by
 * {@link withStorageChangesSuppressed} (a write queued behind sync still counts).
 * An unrelated write that lands while it runs is covered by that one signal.
 */
export async function withTrackedWrite<T>(task: () => Promise<T>): Promise<T> {
  muteAllDepth += 1;
  let result: T;
  try {
    result = await task();
  } finally {
    muteAllDepth -= 1;
  }
  markTrackingChanged();
  return result;
}

/** Monotonic change counter — capture before a sync, compare after. */
export function trackingChangeVersion(): number {
  return version;
}

/** True while some local tracking change has not been covered by a successful sync. */
export function hasUnsyncedTrackingChanges(): boolean {
  return version !== syncedVersion;
}

/** Mark every change up to `upTo` as pushed (a sync that began after them succeeded). */
export function markTrackingSynced(upTo: number): void {
  if (upTo > syncedVersion) syncedVersion = upTo;
}

export function onTrackingChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Jest-only: reset module state between tests. */
export function __resetTrackingChangesForTests(): void {
  listeners.clear();
  version = 0;
  syncedVersion = 0;
  muteAllDepth = 0;
  mutedKeys.clear();
}
