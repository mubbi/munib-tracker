import type { HadithCollectionData, HadithItem } from "@munib-tracker/shared/types";

import { ensureBundledCollectionData } from "@/lib/hadith-bundled";
import { LruMap } from "@/lib/lru-map";

import { createId } from "../id";
import {
  type ItemTimes,
  pruneTombstones,
  readItemTimes,
  withoutItem,
  withTombstone,
} from "../item-tombstones";
import { DB_KEYS } from "../keys";
import {
  KeyedCollection,
  migrateMonolithToShards,
  readJSON,
  readJSONStrict,
  removeKey,
  removeKeyTree,
  storageShardKey,
  withKeyLock,
  writeJSON,
  writeJSONIfSafe,
} from "../store";
import { mergeBookmarks } from "./bookmark-merge";

/** A saved hadith resolved back to its full content for display. */
export interface BookmarkedHadith {
  bookmark: HadithBookmark;
  item: HadithItem;
}

export interface HadithBookmark {
  id: string;
  hadithId: string; // `${collection}:${number}`
  collection: string;
  number: string;
  createdAt: string;
  /** Set when an undo put the bookmark back (see `bookmark-merge.ts`). */
  addedAt?: string;
}

/** Reader display toggles for hadith collection / bookmark screens. */
export interface HadithPrefs {
  showArabic: boolean;
  showNarrator: boolean;
  showGrade: boolean;
  /** NF-2.9 structured isnad chain */
  showIsnad: boolean;
  /** NF-2.8 Arabic sharh / explanation */
  showSharh: boolean;
}

export const DEFAULT_HADITH_PREFS: HadithPrefs = {
  showArabic: true,
  showNarrator: true,
  showGrade: true,
  showIsnad: true,
  showSharh: true,
};

/** Cap in-memory remote collections (disk cache remains authoritative). */
const bookMemory = new LruMap<string, HadithCollectionData>(12);

const bookmarks = new KeyedCollection<HadithBookmark>(DB_KEYS.hadithBookmarks);

/**
 * Every bookmark write (and every write of its removal markers) runs under the
 * collection's key lock, so a toggle and a pulled merge can't lose each other's
 * change and a removal is never seen without its tombstone. `task` returning
 * `undefined` writes nothing and resolves to `fallback`.
 */
function withBookmarks<T>(
  task: (
    map: Record<string, HadithBookmark>,
    removed: ItemTimes,
  ) => { result: T; map: Record<string, HadithBookmark>; removed: ItemTimes } | undefined,
  fallback: T,
): Promise<T> {
  return withKeyLock(DB_KEYS.hadithBookmarks, async () => {
    const map = await readJSONStrict<Record<string, HadithBookmark>>(DB_KEYS.hadithBookmarks, {});
    const removed = readItemTimes(
      await readJSONStrict<unknown>(DB_KEYS.hadithBookmarksRemoved, {}),
    );
    const outcome = task(map, removed);
    if (!outcome) return fallback;
    await writeJSON(DB_KEYS.hadithBookmarksRemoved, outcome.removed);
    await writeJSON(DB_KEYS.hadithBookmarks, outcome.map);
    await writeJSON(DB_KEYS.hadithBookmarksUpdatedAt, new Date().toISOString());
    return outcome.result;
  });
}

function bookShardKey(cacheKey: string): string {
  return storageShardKey(DB_KEYS.hadithBookCache, cacheKey);
}

export const HadithRepository = {
  // ── Reading prefs ──────────────────────────────────────
  async getPrefs(): Promise<HadithPrefs> {
    const stored = await readJSON<Partial<HadithPrefs>>(DB_KEYS.hadithPrefs, {});
    return { ...DEFAULT_HADITH_PREFS, ...stored };
  },

  async updatePrefs(patch: Partial<HadithPrefs>): Promise<HadithPrefs> {
    const next = { ...(await this.getPrefs()), ...patch };
    await writeJSON(DB_KEYS.hadithPrefs, next);
    return next;
  },

  // ── Bookmarks ──────────────────────────────────────────
  async getBookmarks(): Promise<HadithBookmark[]> {
    return (await bookmarks.getAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async isBookmarked(hadithId: string): Promise<boolean> {
    return (await bookmarks.get(hadithId)) != null;
  },

  /**
   * Resolve every bookmarked hadith back to its full content so it can be
   * rendered on the bookmarks screen. Items are looked up from bundled data
   * first, then from the offline cache of any fetched remote collection.
   * Bookmarks whose source content is unavailable (e.g. a remote collection
   * never opened on this device) are dropped from the result.
   */
  async getBookmarkedHadiths(): Promise<BookmarkedHadith[]> {
    const list = await this.getBookmarks();
    const byCollection = new Map<string, Map<string, HadithItem>>();

    const itemsFor = async (collection: string): Promise<Map<string, HadithItem>> => {
      const existing = byCollection.get(collection);
      if (existing) return existing;
      const data: HadithCollectionData | null =
        (await ensureBundledCollectionData(collection)) ?? (await this.getCachedBook(collection));
      const map = new Map<string, HadithItem>((data?.items ?? []).map((it) => [it.id, it]));
      byCollection.set(collection, map);
      return map;
    };

    const resolved: BookmarkedHadith[] = [];
    for (const bookmark of list) {
      const item = (await itemsFor(bookmark.collection)).get(bookmark.hadithId);
      if (item) resolved.push({ bookmark, item });
    }
    return resolved;
  },

  async toggleBookmark(item: Pick<HadithItem, "id" | "collection" | "number">): Promise<boolean> {
    return withBookmarks((map, removed) => {
      const now = new Date().toISOString();
      if (map[item.id]) {
        const { [item.id]: _dropped, ...rest } = map;
        return { result: false, map: rest, removed: withTombstone(removed, item.id, now) };
      }
      const bookmark: HadithBookmark = {
        id: createId("hbm"),
        hadithId: item.id,
        collection: item.collection,
        number: item.number,
        createdAt: now,
      };
      return {
        result: true,
        map: { ...map, [item.id]: bookmark },
        removed: withoutItem(removed, item.id),
      };
    }, false);
  },

  /** Removes a saved hadith and returns the removed record (for an exact Undo). */
  async removeBookmark(hadithId: string): Promise<HadithBookmark | null> {
    return withBookmarks<HadithBookmark | null>((map, removed) => {
      const existing = map[hadithId];
      if (!existing) return undefined;
      const { [hadithId]: _dropped, ...rest } = map;
      return {
        result: existing,
        map: rest,
        removed: withTombstone(removed, hadithId, new Date().toISOString()),
      };
    }, null);
  },

  /**
   * Undo of a removal: puts back the exact record (same id + createdAt) so the
   * saved order and sync identity are unchanged (B-13 pattern), with `addedAt`
   * now so it outranks its own removal marker on every device. No-op if the
   * hadith was saved again in the meantime.
   */
  async restoreBookmark(bookmark: HadithBookmark): Promise<boolean> {
    return withBookmarks((map, removed) => {
      if (map[bookmark.hadithId]) return undefined;
      return {
        result: true,
        map: {
          ...map,
          [bookmark.hadithId]: { ...bookmark, addedAt: new Date().toISOString() },
        },
        removed: withoutItem(removed, bookmark.hadithId),
      };
    }, false);
  },

  // ── Bookmark sync (per-item merge, blob watermark) ─────
  /** Stamps the blob-level watermark used for last-write-wins over the set. */
  async touchBookmarks(): Promise<void> {
    await writeJSON(DB_KEYS.hadithBookmarksUpdatedAt, new Date().toISOString());
  },

  async getBookmarksUpdatedAt(): Promise<string | undefined> {
    return readJSON<string | undefined>(DB_KEYS.hadithBookmarksUpdatedAt, undefined);
  },

  /** Removal markers still in force (pushed as the record's `removed`). */
  async getBookmarksRemoved(): Promise<ItemTimes> {
    return pruneTombstones(
      readItemTimes(await readJSON<unknown>(DB_KEYS.hadithBookmarksRemoved, {})),
    );
  },

  /**
   * Per-item union merge from remote, minus bookmarks removed (on either
   * device) after they were added. Under the collection's key lock, so a
   * bookmark toggled meanwhile isn't lost.
   */
  async applyRemoteBookmarks(
    incoming: HadithBookmark[],
    updatedAt?: string,
    remoteRemoved?: unknown,
  ): Promise<void> {
    await withKeyLock(DB_KEYS.hadithBookmarks, async () => {
      const localMap = await readJSONStrict<Record<string, HadithBookmark>>(
        DB_KEYS.hadithBookmarks,
        {},
      );
      const localRemoved = readItemTimes(
        await readJSONStrict<unknown>(DB_KEYS.hadithBookmarksRemoved, {}),
      );
      const localUpdatedAt = await this.getBookmarksUpdatedAt();
      const { merged, removed, differsFromRemote } = mergeBookmarks(
        localMap,
        incoming,
        (bm) => bm.hadithId,
        { local: localRemoved, remote: readItemTimes(remoteRemoved) },
      );
      await writeJSON(DB_KEYS.hadithBookmarksRemoved, removed);
      await writeJSON(DB_KEYS.hadithBookmarks, merged);
      if (differsFromRemote) {
        // Not what the server holds: stamp now so the next push sends it.
        await this.touchBookmarks();
      } else if (updatedAt) {
        const watermark = localUpdatedAt && localUpdatedAt > updatedAt ? localUpdatedAt : updatedAt;
        await writeJSON(DB_KEYS.hadithBookmarksUpdatedAt, watermark);
      }
    });
  },

  // ── Offline cache of fetched books (D6) ────────────────
  async getCachedBook(cacheKey: string): Promise<HadithCollectionData | null> {
    const hit = bookMemory.get(cacheKey);
    if (hit) return hit;

    await migrateMonolithToShards(DB_KEYS.hadithBookCache);
    const stored = await readJSON<HadithCollectionData | null>(bookShardKey(cacheKey), null);
    if (stored) bookMemory.set(cacheKey, stored);
    return stored;
  },

  /**
   * Cache a fetched collection. Always kept in the in-memory session cache so
   * re-opening it doesn't refetch; only persisted to on-device storage when
   * `persist` is true (the user's "save hadith locally" preference). When false
   * it lives for the session only and nothing is written to disk.
   */
  async setCachedBook(cacheKey: string, data: HadithCollectionData, persist = true): Promise<void> {
    bookMemory.set(cacheKey, data);

    if (!persist) return;

    // Best-effort: a full collection can exceed the storage quota (notably
    // localStorage on web). Never let a cache-write failure break the fetch —
    // the collection simply won't be available offline.
    try {
      await migrateMonolithToShards(DB_KEYS.hadithBookCache);
      await writeJSONIfSafe(bookShardKey(cacheKey), data);
    } catch {
      // storage full / unavailable / over CursorWindow-safe size — skip caching
    }
  },

  /** Clears only the offline collection cache (keeps bookmarks) — for NF-1.14. */
  async clearBookCache(): Promise<void> {
    bookMemory.clear();
    await removeKeyTree(DB_KEYS.hadithBookCache);
  },

  async clear(): Promise<void> {
    bookMemory.clear();
    await Promise.all([
      bookmarks.clear(),
      removeKey(DB_KEYS.hadithBookmarksUpdatedAt),
      removeKey(DB_KEYS.hadithBookmarksRemoved),
      removeKeyTree(DB_KEYS.hadithBookCache),
      removeKey(DB_KEYS.hadithPrefs),
    ]);
  },
};

export type HadithRepositoryType = typeof HadithRepository;
