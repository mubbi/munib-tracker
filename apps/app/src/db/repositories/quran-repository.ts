import type {
  MushafLayoutId,
  QuranArabicScript,
  QuranReaderLayout,
  QuranRepeatMode,
  QuranTranslationAudio,
} from "@munib-tracker/shared/types";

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
  readJSON,
  readJSONStrict,
  removeKey,
  withKeyLock,
  writeJSON,
} from "../store";
import { mergeBookmarks } from "./bookmark-merge";

export interface QuranBookmark {
  id: string;
  surah: number;
  ayah: number;
  createdAt: string;
  /** Set when an undo put the bookmark back (see `bookmark-merge.ts`). */
  addedAt?: string;
}

export interface QuranLastRead {
  surah: number;
  ayah: number;
  page?: number;
  updatedAt: string;
}

export interface QuranPrefs {
  preferredTranslationIds: string[];
  preferredReciterDir: string;
  /** Word-by-word glosses under each ayah (NF-2.7, cache-first from api.quran.com). */
  showWordByWord?: boolean;
  /** Colored tajweed markup for Arabic lines (cache-first from api.alquran.cloud). */
  showTajweed?: boolean;
  /** Optional second translation shown side-by-side beneath the first (NF-1.13). */
  secondaryTranslationId?: string;
  /**
   * On-demand tafsir edition id (`spa5k` / fawaz Siraj). Empty / unset = none
   * selected until the user picks one (NF-1.10).
   */
  preferredTafsirId?: string;
  /** Reader layout: ayah cards, page view, or mushaf lines (NF-1.11). */
  readerLayout?: QuranReaderLayout;
  /** Arabic script of the ayah / page readers (Indo-Pak needs the hosted pack). */
  arabicScript?: QuranArabicScript;
  /** Printed mushaf the Mushaf layout follows (Madani 15 lines, or an Indo-Pak print). */
  mushafLayout?: MushafLayoutId;
  /** Speak translation after each Arabic ayah via native TTS. */
  translationAudio?: QuranTranslationAudio;
  /** Repeat plan for ayah-study playback. */
  repeatMode?: QuranRepeatMode;
  /** Inclusive ayah range when `repeatMode` is `"range"`. */
  repeatRange?: { start: number; end: number };
  /** Preferred TTS voice identifier per BCP-47 language tag. */
  ttsVoiceByLang?: Record<string, string>;
}

/** Furthest ayah reached per surah. */
export type QuranReadingProgress = Record<number, { furthestAyah: number; updatedAt: string }>;

export const DEFAULT_QURAN_PREFS: QuranPrefs = {
  preferredTranslationIds: ["en-pickthall"],
  preferredReciterDir: "Alafasy_128kbps",
  showWordByWord: false,
  showTajweed: false,
  readerLayout: "ayah",
  arabicScript: "uthmani",
  mushafLayout: "madani-15",
  translationAudio: "off",
  repeatMode: "off",
  ttsVoiceByLang: {},
};

const bookmarks = new KeyedCollection<QuranBookmark>(DB_KEYS.quranBookmarks);

function bookmarkKey(surah: number, ayah: number): string {
  return `${surah}:${ayah}`;
}

/**
 * Every bookmark write (and every write of its removal markers) runs under the
 * collection's key lock, so a toggle and a pulled merge can't lose each other's
 * change and a removal is never seen without its tombstone. `task` returning
 * `undefined` writes nothing and resolves to `fallback`.
 */
function withBookmarks<T>(
  task: (
    map: Record<string, QuranBookmark>,
    removed: ItemTimes,
  ) => { result: T; map: Record<string, QuranBookmark>; removed: ItemTimes } | undefined,
  fallback: T,
): Promise<T> {
  return withKeyLock(DB_KEYS.quranBookmarks, async () => {
    const map = await readJSONStrict<Record<string, QuranBookmark>>(DB_KEYS.quranBookmarks, {});
    const removed = readItemTimes(await readJSONStrict<unknown>(DB_KEYS.quranBookmarksRemoved, {}));
    const outcome = task(map, removed);
    if (!outcome) return fallback;
    await writeJSON(DB_KEYS.quranBookmarksRemoved, outcome.removed);
    await writeJSON(DB_KEYS.quranBookmarks, outcome.map);
    await writeJSON(DB_KEYS.quranBookmarksUpdatedAt, new Date().toISOString());
    return outcome.result;
  });
}

export const QuranRepository = {
  // ── Bookmarks ──────────────────────────────────────────
  async getBookmarks(): Promise<QuranBookmark[]> {
    return (await bookmarks.getAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async isBookmarked(surah: number, ayah: number): Promise<boolean> {
    return (await bookmarks.get(bookmarkKey(surah, ayah))) != null;
  },

  async toggleBookmark(surah: number, ayah: number): Promise<boolean> {
    const key = bookmarkKey(surah, ayah);
    return withBookmarks((map, removed) => {
      const now = new Date().toISOString();
      if (map[key]) {
        const { [key]: _dropped, ...rest } = map;
        return { result: false, map: rest, removed: withTombstone(removed, key, now) };
      }
      return {
        result: true,
        map: { ...map, [key]: { id: createId("qbm"), surah, ayah, createdAt: now } },
        removed: withoutItem(removed, key),
      };
    }, false);
  },

  async removeBookmark(surah: number, ayah: number): Promise<void> {
    const key = bookmarkKey(surah, ayah);
    await withBookmarks((map, removed) => {
      const { [key]: _dropped, ...rest } = map;
      return {
        result: undefined,
        map: rest,
        removed: withTombstone(removed, key, new Date().toISOString()),
      };
    }, undefined);
  },

  /**
   * Undo of a removal: re-insert the exact prior record (same id, createdAt,
   * so it keeps its place) with `addedAt` now, which outranks its own removal
   * marker on every device. A no-op when the ayah was re-bookmarked meanwhile.
   */
  async restoreBookmark(bookmark: QuranBookmark): Promise<boolean> {
    const key = bookmarkKey(bookmark.surah, bookmark.ayah);
    return withBookmarks((map, removed) => {
      if (map[key]) return undefined;
      return {
        result: true,
        map: { ...map, [key]: { ...bookmark, addedAt: new Date().toISOString() } },
        removed: withoutItem(removed, key),
      };
    }, false);
  },

  // ── Bookmark sync (per-item merge, blob watermark) ─────
  /** Stamps the blob-level watermark used for last-write-wins over the set. */
  async touchBookmarks(): Promise<void> {
    await writeJSON(DB_KEYS.quranBookmarksUpdatedAt, new Date().toISOString());
  },

  async getBookmarksUpdatedAt(): Promise<string | undefined> {
    return readJSON<string | undefined>(DB_KEYS.quranBookmarksUpdatedAt, undefined);
  },

  /** Removal markers still in force (pushed as the record's `removed`). */
  async getBookmarksRemoved(): Promise<ItemTimes> {
    return pruneTombstones(
      readItemTimes(await readJSON<unknown>(DB_KEYS.quranBookmarksRemoved, {})),
    );
  },

  /**
   * Per-item union merge from remote, minus bookmarks removed (on either
   * device) after they were added. Under the collection's key lock, so a
   * bookmark toggled meanwhile isn't lost.
   */
  async applyRemoteBookmarks(
    incoming: QuranBookmark[],
    updatedAt?: string,
    remoteRemoved?: unknown,
  ): Promise<void> {
    await withKeyLock(DB_KEYS.quranBookmarks, async () => {
      const localMap = await readJSONStrict<Record<string, QuranBookmark>>(
        DB_KEYS.quranBookmarks,
        {},
      );
      const localRemoved = readItemTimes(
        await readJSONStrict<unknown>(DB_KEYS.quranBookmarksRemoved, {}),
      );
      const localUpdatedAt = await this.getBookmarksUpdatedAt();
      const { merged, removed, differsFromRemote } = mergeBookmarks(
        localMap,
        incoming,
        (bm) => bookmarkKey(bm.surah, bm.ayah),
        { local: localRemoved, remote: readItemTimes(remoteRemoved) },
      );
      await writeJSON(DB_KEYS.quranBookmarksRemoved, removed);
      await writeJSON(DB_KEYS.quranBookmarks, merged);
      if (differsFromRemote) {
        // Not what the server holds: stamp now so the next push sends it.
        await this.touchBookmarks();
      } else if (updatedAt) {
        const watermark = localUpdatedAt && localUpdatedAt > updatedAt ? localUpdatedAt : updatedAt;
        await writeJSON(DB_KEYS.quranBookmarksUpdatedAt, watermark);
      }
    });
  },

  // ── Last read ──────────────────────────────────────────
  async getLastRead(): Promise<QuranLastRead | null> {
    return readJSON<QuranLastRead | null>(DB_KEYS.quranLastRead, null);
  },

  async setLastRead(surah: number, ayah: number, page?: number): Promise<void> {
    await writeJSON(DB_KEYS.quranLastRead, {
      surah,
      ayah,
      page,
      updatedAt: new Date().toISOString(),
    } satisfies QuranLastRead);
  },

  /** Applies a pulled last-read position, newest-wins on its own `updatedAt`. */
  async applyRemoteLastRead(incoming: QuranLastRead): Promise<void> {
    const current = await this.getLastRead();
    if (current?.updatedAt && incoming.updatedAt && current.updatedAt >= incoming.updatedAt) {
      return;
    }
    await writeJSON(DB_KEYS.quranLastRead, incoming);
  },

  // ── Reading progress ───────────────────────────────────
  async getReadingProgress(): Promise<QuranReadingProgress> {
    return readJSON<QuranReadingProgress>(DB_KEYS.quranReadingProgress, {});
  },

  async recordProgress(surah: number, ayah: number): Promise<void> {
    const progress = await this.getReadingProgress();
    const existing = progress[surah];
    if (!existing || ayah > existing.furthestAyah) {
      progress[surah] = { furthestAyah: ayah, updatedAt: new Date().toISOString() };
      await writeJSON(DB_KEYS.quranReadingProgress, progress);
    }
  },

  // ── Preferences ────────────────────────────────────────
  async getPrefs(): Promise<QuranPrefs> {
    const raw = await readJSON<Partial<QuranPrefs> & { script?: unknown }>(DB_KEYS.quranPrefs, {});
    // B5: the never-read `script` field is gone; tolerate (and drop) it in old blobs.
    const { script: _removed, ...stored } = raw;
    return { ...DEFAULT_QURAN_PREFS, ...stored };
  },

  async updatePrefs(patch: Partial<QuranPrefs>): Promise<QuranPrefs> {
    const next = { ...(await this.getPrefs()), ...patch };
    await writeJSON(DB_KEYS.quranPrefs, next);
    return next;
  },

  async clear(): Promise<void> {
    await Promise.all([
      bookmarks.clear(),
      removeKey(DB_KEYS.quranBookmarksUpdatedAt),
      removeKey(DB_KEYS.quranBookmarksRemoved),
      removeKey(DB_KEYS.quranLastRead),
      removeKey(DB_KEYS.quranReadingProgress),
      removeKey(DB_KEYS.quranPrefs),
    ]);
  },
};

export type QuranRepositoryType = typeof QuranRepository;
