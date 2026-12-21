import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS, isPromptSyncKey, PROMPT_SYNC_EXCLUDED, PROMPT_SYNC_KEYS } from "@/db/keys";
import { removeKey, storageShardKey, writeJSON } from "@/db/store";
import {
  __resetTrackingChangesForTests,
  hasUnsyncedTrackingChanges,
  onTrackingChanged,
  trackingChangeVersion,
  withStorageChangesSuppressed,
  withTrackedWrite,
} from "@/lib/sync/tracking-changes";

import { BLOB_ENTITIES } from "./blob-sync";

/**
 * Guard for the "push soon after a local edit" signal: every synced storage key
 * either raises it from `db/store` (PROMPT_SYNC_KEYS) or is excluded with a
 * reason, so a new sync entity can't silently wait for the next foreground sync.
 */

/** Typed-entity storage (`sync/records.ts` + `sync-engine.ts`). */
const TYPED_SYNC_STORAGE = [
  DB_KEYS.prayerLogs,
  DB_KEYS.zikrProgress,
  DB_KEYS.qazaCounters,
  DB_KEYS.qazaRoza,
  DB_KEYS.userPreferences,
  DB_KEYS.duaFavorites,
  DB_KEYS.duroodFavorites,
  DB_KEYS.nameFavorites,
  DB_KEYS.quranBookmarks,
  DB_KEYS.quranLastRead,
  DB_KEYS.hadithBookmarks,
  DB_KEYS.customTasbeeh,
  DB_KEYS.tombstones,
];

beforeEach(async () => {
  __resetTrackingChangesForTests();
  await AsyncStorage.clear();
});

describe("PROMPT_SYNC_KEYS coverage", () => {
  it.each([
    ...TYPED_SYNC_STORAGE.map((key) => ["typed", key] as const),
    ...BLOB_ENTITIES.map((entity) => [entity.entity, entity.storageKey] as const),
  ])("%s (%s) signals or is excluded with a reason", (_entity, key) => {
    expect(isPromptSyncKey(key) || key in PROMPT_SYNC_EXCLUDED).toBe(true);
  });

  it("lists no key twice and excludes nothing it also lists", () => {
    expect(new Set(PROMPT_SYNC_KEYS).size).toBe(PROMPT_SYNC_KEYS.length);
    for (const key of Object.keys(PROMPT_SYNC_EXCLUDED)) {
      expect(PROMPT_SYNC_KEYS).not.toContain(key);
    }
  });

  it("only lists keys that sync (or feed a vault mirror)", () => {
    const synced = new Set<string>([
      ...TYPED_SYNC_STORAGE,
      ...BLOB_ENTITIES.map((e) => e.storageKey),
      // Watermarks travel with their blob; the khushu journal mirrors into vault_khushu.
      DB_KEYS.duaFavoritesUpdatedAt,
      DB_KEYS.duroodFavoritesUpdatedAt,
      DB_KEYS.nameFavoritesUpdatedAt,
      DB_KEYS.quranBookmarksUpdatedAt,
      DB_KEYS.hadithBookmarksUpdatedAt,
      DB_KEYS.customTasbeehUpdatedAt,
      // Per-item add / removal times travel as fields of their list's record.
      DB_KEYS.duaFavoritesItems,
      DB_KEYS.duroodFavoritesItems,
      DB_KEYS.nameFavoritesItems,
      DB_KEYS.quranBookmarksRemoved,
      DB_KEYS.hadithBookmarksRemoved,
      DB_KEYS.khushuJournal,
      // D78: the fasting-day claims mirror into vault_fastingdebt.
      DB_KEYS.fastingDayClaims,
    ]);
    expect(PROMPT_SYNC_KEYS.filter((key) => !synced.has(key))).toEqual([]);
  });

  it("matches shards of a listed key but not unrelated keys", () => {
    expect(isPromptSyncKey(storageShardKey(DB_KEYS.quranNotes, "2:255"))).toBe(true);
    expect(isPromptSyncKey(DB_KEYS.syncMetadata)).toBe(false);
    expect(isPromptSyncKey(DB_KEYS.autoQazaCheckedAt)).toBe(false);
    expect(isPromptSyncKey(storageShardKey(DB_KEYS.quranEditionCache, "x"))).toBe(false);
  });
});

describe("storage write signal", () => {
  it("raises a change when a synced key is written or removed, not for other keys", async () => {
    const listener = jest.fn();
    const unsubscribe = onTrackingChanged(listener);
    try {
      await writeJSON(DB_KEYS.fasting, { "2026-03-10": "fasted" });
      await removeKey(DB_KEYS.fasting);
      await writeJSON(DB_KEYS.weatherCache, {});
      await writeJSON(DB_KEYS.autoQazaCheckedAt, "2026-03-10T00:00:00.000Z");
    } finally {
      unsubscribe();
    }
    expect(listener).toHaveBeenCalledTimes(2);
    expect(hasUnsyncedTrackingChanges()).toBe(true);
  });

  it("ignores writes made while sync applies pulled data", async () => {
    await withStorageChangesSuppressed(() => writeJSON(DB_KEYS.prayerLogs, {}));
    expect(trackingChangeVersion()).toBe(0);
  });

  it("raises exactly one change per tracked write, even inside a sync apply", async () => {
    await withStorageChangesSuppressed(() =>
      withTrackedWrite(async () => {
        await writeJSON(DB_KEYS.prayerLogs, {});
        await writeJSON(DB_KEYS.qazaCounters, []);
      }),
    );
    expect(trackingChangeVersion()).toBe(1);
  });

  it("raises nothing when a tracked write fails", async () => {
    await expect(
      withTrackedWrite(async () => {
        throw new Error("disk full");
      }),
    ).rejects.toThrow("disk full");
    expect(trackingChangeVersion()).toBe(0);
  });
});
