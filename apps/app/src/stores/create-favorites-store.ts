import { useEffect } from "react";

import {
  type ItemTimes,
  isEmptyTimes,
  isRemovedAfterAdd,
  laterTime,
  mergeItemTimes,
  pruneTombstones,
  readItemTimes,
  withoutItem,
  withTombstone,
} from "@/db/item-tombstones";
import { readJSON, readJSONStrict, withKeyLock, writeJSON } from "@/db/store";

import { createStore, type Store, useStore } from "./create-store";

/**
 * Standalone favorites store: an ordered id list persisted to its own
 * AsyncStorage key, plus a sibling `updatedAt` watermark so the whole list can
 * sync as a single record (mirrors the zikr `favorites` entity). Shared by
 * dua, durood, and 99-names favorites — one implementation, three stores (and
 * the device-local dua recents, which pass no `itemsKey`).
 *
 * Synced lists merge per item (`applyRemote`): a union of both sides, minus
 * every id whose removal is newer than its add (`db/item-tombstones.ts`). The
 * add times and removal markers live under `itemsKey` and travel as the
 * record's `added` / `removed` fields.
 */
export interface FavoritesBlob {
  order: string[];
  updatedAt?: string;
  /** When each listed id was added (ids saved before tombstones existed have none). */
  added?: ItemTimes;
  /** When each id was removed (pruned after `TOMBSTONE_TTL_DAYS`). */
  removed?: ItemTimes;
}

/** What `itemsKey` stores. */
interface FavoriteItemTimes {
  added?: ItemTimes;
  removed?: ItemTimes;
}

interface FavoritesState {
  order: string[];
  updatedAt?: string;
  isReady: boolean;
  load: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  setOrder: (order: string[]) => Promise<void>;
  restore: (id: string, index: number) => Promise<void>;
}

export interface FavoritesActions {
  load: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  setOrder: (order: string[]) => Promise<void>;
  /**
   * Undo of an un-save: put `id` back at its old position (B-30) instead of
   * appending it, so user-ordered lists keep their order. No-op when present.
   */
  restore: (id: string, index: number) => Promise<void>;
}

/** `order` with `id` re-inserted at `index` (clamped); unchanged when already present. */
export function reinsertFavorite(order: readonly string[], id: string, index: number): string[] {
  if (order.includes(id)) return [...order];
  const next = [...order];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, id);
  return next;
}

/** One side of a favorites merge. */
export interface FavoritesListState {
  order: readonly string[];
  added?: ItemTimes;
  removed?: ItemTimes;
}

/**
 * Per-item merge of the local list and a pulled one: local order first, then
 * the remote ids it lacks, without every id removed after it was added (on
 * either side). `differsFromRemote` is true when the result shows a different
 * set of ids than the server copy (an id only this device has, or one this
 * device's tombstone removed): the caller then stamps it "now" so the next
 * push carries it. Order alone never counts, so two devices that only order
 * the list differently don't keep re-stamping each other.
 */
export function mergeFavoriteLists(
  local: FavoritesListState,
  remote: FavoritesListState,
  nowMs: number = Date.now(),
): { order: string[]; added: ItemTimes; removed: ItemTimes; differsFromRemote: boolean } {
  const localIds = new Set(local.order);
  const remoteIds = new Set(remote.order);
  const tombstones = pruneTombstones(
    mergeItemTimes(local.removed ?? {}, remote.removed ?? {}),
    nowMs,
  );
  const order: string[] = [];
  const added: ItemTimes = {};
  let removed = tombstones;
  const seen = new Set<string>();
  for (const id of [...local.order, ...remote.order]) {
    if (seen.has(id)) continue;
    seen.add(id);
    const addedAt = laterTime(
      localIds.has(id) ? local.added?.[id] : undefined,
      remoteIds.has(id) ? remote.added?.[id] : undefined,
    );
    if (isRemovedAfterAdd(addedAt, tombstones[id])) continue;
    order.push(id);
    if (addedAt !== undefined) added[id] = addedAt;
    removed = withoutItem(removed, id);
  }
  const kept = new Set(order);
  const differsFromRemote =
    order.some((id) => !remoteIds.has(id)) || remote.order.some((id) => !kept.has(id));
  return { order, added, removed, differsFromRemote };
}

export interface FavoritesStoreApi {
  store: Store<FavoritesState>;
  /** Reads the persisted blob directly (used by the sync snapshot builder). */
  readBlob: () => Promise<FavoritesBlob>;
  /** Applies a pulled list: per-item merge (see {@link mergeFavoriteLists}). */
  applyRemote: (
    order: string[],
    updatedAt?: string,
    items?: { added?: unknown; removed?: unknown },
  ) => Promise<void>;
  /** Stable action singleton — never changes reference. */
  actions: FavoritesActions;
}

/**
 * @param itemsKey Where the per-item add / removal times are kept. Without it
 *   (device-local lists) none are recorded.
 */
export function createFavoritesStore(
  storageKey: string,
  updatedAtKey: string,
  itemsKey?: string,
): FavoritesStoreApi {
  async function readItemTimesAt(strict: boolean): Promise<Required<FavoriteItemTimes>> {
    if (!itemsKey) return { added: {}, removed: {} };
    const stored = await (strict ? readJSONStrict : readJSON)<FavoriteItemTimes>(itemsKey, {});
    return { added: readItemTimes(stored?.added), removed: readItemTimes(stored?.removed) };
  }

  async function readBlob(): Promise<FavoritesBlob> {
    const [order, updatedAt, times] = await Promise.all([
      readJSON<string[]>(storageKey, []),
      readJSON<string | undefined>(updatedAtKey, undefined),
      readItemTimesAt(false),
    ]);
    const blob: FavoritesBlob = { order, updatedAt };
    const listed = new Set(order);
    const added = Object.fromEntries(Object.entries(times.added).filter(([id]) => listed.has(id)));
    const removed = pruneTombstones(times.removed);
    if (!isEmptyTimes(added)) blob.added = added;
    if (!isEmptyTimes(removed)) blob.removed = removed;
    return blob;
  }

  /**
   * Every read-modify-write of the list (local edits, load and the sync apply)
   * runs under the list key's lock, so a toggle and a pulled merge can't
   * overwrite each other. The item times are only written under it too.
   */
  const locked = <T>(task: () => Promise<T>) => withKeyLock(storageKey, task);

  async function writeItemTimes(times: Required<FavoriteItemTimes>): Promise<void> {
    if (!itemsKey) return;
    await writeJSON<FavoriteItemTimes>(itemsKey, {
      ...(isEmptyTimes(times.added) ? {} : { added: times.added }),
      ...(isEmptyTimes(times.removed) ? {} : { removed: times.removed }),
    });
  }

  /**
   * Writes `order` stamped now, in memory and on disk, recording an add time
   * for every new id and a removal marker for every dropped one. Call inside
   * {@link locked}.
   */
  async function writeLocal(order: string[]): Promise<void> {
    const updatedAt = new Date().toISOString();
    const previous = store.getState().order;
    if (itemsKey) {
      const times = await readItemTimesAt(true);
      const before = new Set(previous);
      const after = new Set(order);
      let { added, removed } = times;
      for (const id of order) {
        if (before.has(id)) continue;
        added = { ...added, [id]: updatedAt };
        removed = withoutItem(removed, id);
      }
      for (const id of previous) {
        if (after.has(id)) continue;
        added = withoutItem(added, id);
        removed = withTombstone(removed, id, updatedAt);
      }
      await writeItemTimes({ added, removed });
    }
    store.setState({ order, updatedAt });
    await Promise.all([writeJSON(storageKey, order), writeJSON(updatedAtKey, updatedAt)]);
  }

  const store = createStore<FavoritesState>((set, get) => {
    /** Edits wait for the first load, so they never start from the empty initial list. */
    async function ensureLoaded(): Promise<void> {
      if (!get().isReady) await get().load();
    }

    return {
      order: [],
      updatedAt: undefined,
      isReady: false,

      load() {
        return locked(async () => {
          const [order, updatedAt] = await Promise.all([
            readJSON<string[]>(storageKey, []),
            readJSON<string | undefined>(updatedAtKey, undefined),
          ]);
          set({ order, updatedAt, isReady: true });
        });
      },

      async toggle(id) {
        await ensureLoaded();
        await locked(async () => {
          const current = get().order;
          await writeLocal(
            current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id],
          );
        });
      },

      async setOrder(order) {
        await ensureLoaded();
        await locked(() => writeLocal(order));
      },

      async restore(id, index) {
        await ensureLoaded();
        await locked(async () => {
          const current = get().order;
          if (current.includes(id)) return;
          await writeLocal(reinsertFavorite(current, id, index));
        });
      },
    };
  });

  function applyRemote(
    order: string[],
    updatedAt?: string,
    items?: { added?: unknown; removed?: unknown },
  ): Promise<void> {
    return locked(async () => {
      const localUpdatedAt = await readJSON<string | undefined>(updatedAtKey, undefined);
      // Strict: a list storage failed to return is never merged as empty.
      const localOrder = await readJSONStrict<string[]>(storageKey, []);
      const localTimes = await readItemTimesAt(true);
      const merged = mergeFavoriteLists(
        { order: localOrder, ...localTimes },
        {
          order,
          // Device-local lists keep no tombstones, so they ignore pulled ones too.
          added: itemsKey ? readItemTimes(items?.added) : {},
          removed: itemsKey ? readItemTimes(items?.removed) : {},
        },
      );
      // The result differs from the server copy: stamp it now so the next
      // push carries it (with the newer watermark it would never be pushed).
      const nextUpdatedAt = merged.differsFromRemote
        ? new Date().toISOString()
        : localUpdatedAt && updatedAt
          ? localUpdatedAt >= updatedAt
            ? localUpdatedAt
            : updatedAt
          : (updatedAt ?? localUpdatedAt);
      await writeItemTimes(merged);
      await writeJSON(storageKey, merged.order);
      if (nextUpdatedAt) await writeJSON(updatedAtKey, nextUpdatedAt);
      if (store.getState().isReady) {
        store.setState({ order: merged.order, updatedAt: nextUpdatedAt });
      }
    });
  }

  // Stable singleton — actions never change reference, so no subscription needed.
  const actions: FavoritesActions = {
    load: () => store.getState().load(),
    toggle: (id) => store.getState().toggle(id),
    setOrder: (order) => store.getState().setOrder(order),
    restore: (id, index) => store.getState().restore(id, index),
  };

  return {
    store,
    readBlob,
    applyRemote,
    actions,
  };
}

// Hooks live at module scope (Biome `noComponentHookFactories`); each domain
// store binds them to its own api in a module-level `use*` wrapper.

/** Kicks off the one-time AsyncStorage load for a favorites store. */
export function useEnsureFavoritesLoaded(api: FavoritesStoreApi): void {
  useEffect(() => {
    if (!api.store.getState().isReady) void api.store.getState().load();
  }, [api]);
}

export function useFavoritesOrder(api: FavoritesStoreApi): string[] {
  return useStore(api.store, (s) => s.order);
}

export function useIsInFavorites(api: FavoritesStoreApi, id: string): boolean {
  return useStore(api.store, (s) => s.order.includes(id));
}
