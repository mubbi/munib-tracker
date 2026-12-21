import type {
  SyncPullResponseDto,
  SyncPushResponseDto,
  SyncRecordDto,
} from "@munib-tracker/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { syncPull, syncPush } from "@/api/endpoints";
import type { StoredSession } from "@/auth/session-store";
import { SessionStore } from "@/auth/session-store";
import {
  HadithRepository,
  PrayerRepository,
  PreferencesRepository,
  QazaRepository,
  QuranRepository,
  TombstoneRepository,
  ZikrRepository,
} from "@/db";
import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { isAppReloadInProgress } from "@/lib/cloud-api-reload-gate";
import {
  clearPreferencesDirty,
  hasPendingPreferenceChanges,
  markPreferencesDirty,
} from "@/lib/sync/preferences-cloud-sync";
import {
  __resetTrackingChangesForTests,
  hasUnsyncedTrackingChanges,
} from "@/lib/sync/tracking-changes";
import { wipeLocalDeviceData } from "@/lib/wipe-local-data";
import { customTasbeehStore, readCustomTasbeehBlob } from "@/stores/custom-tasbeeh-store";
import { applyRemoteDuaFavorites, readDuaFavoritesBlob } from "@/stores/dua-favorites-store";
import { readDuroodFavoritesBlob } from "@/stores/durood-favorites-store";
import { readNameFavoritesBlob } from "@/stores/name-favorites-store";
import { quranStore } from "@/stores/quran-store";
import { resetRemoteConfig, setRemoteSwitches } from "@/test-support/remote-config";

import {
  __setBlobSyncModuleForTests,
  __setSyncSleepForTests,
  chunkPushRecords,
  markResetHandled,
  readSyncMetadata,
  runSync,
  SYNC_PULL_PAGE_SIZE,
  SYNC_PULL_VERSION,
  SYNC_PUSH_CHUNK_CHARS,
  SYNC_PUSH_CHUNK_RECORDS,
  SYNC_RATE_LIMIT_DELAYS_MS,
  SYNC_RETRY_AFTER_MAX_MS,
} from "./sync-engine";

// jest.mock is hoisted above the imports by babel-jest, so the endpoints module
// is mocked before sync-engine (and this file) import it.
jest.mock("@/api/endpoints", () => ({
  syncPull: jest.fn(),
  syncPush: jest.fn(),
}));

jest.mock("@/lib/cloud-api-reload-gate", () => ({
  isAppReloadInProgress: jest.fn(() => false),
}));

jest.mock("@/lib/wipe-local-data", () => ({
  wipeLocalDeviceData: jest.fn(async () => undefined),
}));

// Jest can't `import()` without --experimental-vm-modules; inject blob-sync after
// mocks so suite-level mocks still apply (do not require sync-engine from jest.setup).
__setBlobSyncModuleForTests(require("./blob-sync") as typeof import("./blob-sync"));

const mockPush = syncPush as jest.MockedFunction<typeof syncPush>;
const mockPull = syncPull as jest.MockedFunction<typeof syncPull>;
const mockReloadInProgress = isAppReloadInProgress as jest.MockedFunction<
  typeof isAppReloadInProgress
>;
const mockWipeLocalDeviceData = wipeLocalDeviceData as jest.MockedFunction<
  typeof wipeLocalDeviceData
>;

const user: StoredSession = {
  accessToken: "access",
  refreshToken: "refresh",
  accountType: "user",
  userId: "u1",
};

function pushResult(over: Partial<SyncPushResponseDto> = {}): SyncPushResponseDto {
  return { accepted: 0, conflicts: [], ...over };
}
function pullResult(over: Partial<SyncPullResponseDto> = {}): SyncPullResponseDto {
  return { changes: [], serverTime: "2026-07-04T00:00:00.000Z", ...over };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockReloadInProgress.mockReturnValue(false);
  clearPreferencesDirty();
  mockPush.mockReset();
  mockPull.mockReset();
  mockWipeLocalDeviceData.mockClear();
  mockPush.mockResolvedValue(pushResult());
  mockPull.mockResolvedValue(pullResult());
});

describe("runSync", () => {
  it("never syncs a guest account", async () => {
    const res = await runSync({ ...user, accountType: "guest" });
    expect(res).toEqual({ status: "skipped", reason: "guest" });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockPull).not.toHaveBeenCalled();
  });

  it("skips sync while a native reload is in progress", async () => {
    mockReloadInProgress.mockReturnValue(true);
    const res = await runSync(user);
    expect(res).toEqual({ status: "skipped", reason: "reload" });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("pushes local records and stores the server time as the next pull cursor", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "fajr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T05:00:00.000Z",
      source: "manual",
    });
    mockPull.mockResolvedValue(pullResult({ serverTime: "2026-07-04T10:00:00.000Z" }));

    const res = await runSync(user);

    expect(res.status).toBe("ok");
    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(pushed.some((r) => r.entity === "prayer_logs")).toBe(true);
    const meta = await readJSON<{ lastSyncedAt?: string }>(DB_KEYS.syncMetadata, {});
    expect(meta.lastSyncedAt).toBe("2026-07-04T10:00:00.000Z");
  });

  it("skips the push request when no local records changed", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      privacyCleanup: 1,
      lastPushedAt: "2999-01-01T00:00:00.000Z",
      lastSyncedAt: "2026-07-04T00:00:00.000Z",
    });

    const result = await runSync(user);

    expect(result.status).toBe("ok");
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockPull).toHaveBeenCalledTimes(1);
  });

  it("applies a pulled prayer log into the local store", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "prayer_logs",
            id: "dhuhr::2026-07-03",
            data: {
              id: "x",
              prayerId: "dhuhr",
              date: "2026-07-03",
              status: "completed",
              updatedAt: "2026-07-03T13:00:00.000Z",
              source: "sync",
            },
            updatedAt: "2026-07-03T13:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    const log = await PrayerRepository.getLog("dhuhr", "2026-07-03");
    expect(log?.status).toBe("completed");
  });

  it("keeps a newer local log when the pulled copy is older (last-write-wins)", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "fajr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T10:00:00.000Z",
      source: "manual",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "prayer_logs",
            id: "fajr::2026-07-03",
            data: {
              id: "old",
              prayerId: "fajr",
              date: "2026-07-03",
              status: "missed",
              updatedAt: "2026-07-03T05:00:00.000Z",
              source: "sync",
            },
            updatedAt: "2026-07-03T05:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    const log = await PrayerRepository.getLog("fajr", "2026-07-03");
    expect(log?.status).toBe("completed");
  });

  it("removes a local log when a deletion is pulled", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "asr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T10:00:00.000Z",
      source: "manual",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "prayer_logs",
            id: "asr::2026-07-03",
            data: { prayerId: "asr", date: "2026-07-03" },
            updatedAt: "2026-07-03T11:00:00.000Z",
            deletedAt: "2026-07-03T11:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect(await PrayerRepository.getLog("asr", "2026-07-03")).toBeUndefined();
  });

  it("wipes stale local data when a server reset marker is pulled", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "maghrib",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T19:00:00.000Z",
      source: "manual",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "data_reset",
            id: "data_reset",
            data: { resetAt: "2026-07-04T00:00:00.000Z" },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);
  });

  it("applies conflict records returned by push", async () => {
    // Local must emit a record so push runs and can return conflicts.
    await QazaRepository.setCounter("fajr", 1, 0);
    const newer = new Date(Date.now() + 60_000).toISOString();
    mockPush.mockResolvedValue(
      pushResult({
        conflicts: [
          {
            entity: "qaza_entries",
            id: "fajr",
            data: { prayerId: "fajr", remaining: 7, completed: 2, updatedAt: newer },
            updatedAt: newer,
          },
        ],
      }),
    );

    await runSync(user);

    const counter = await QazaRepository.getCounter("fajr");
    expect(counter.remaining).toBe(7);
    expect(counter.completed).toBe(2);
  });

  it("applies pulled favorites and preferences", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "favorites",
            id: "favorites",
            data: { ids: ["z9"], order: ["z9"] },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "preferences",
            id: "preferences",
            data: { locale: "ur" },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    const prefs = await PreferencesRepository.get();
    expect(prefs.favoriteZikrIds).toEqual(["z9"]);
    expect(prefs.locale).toBe("ur");
  });

  it("does not overwrite a pending local locale from a pulled preferences record", async () => {
    await PreferencesRepository.update({ locale: "en" });
    markPreferencesDirty();

    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "preferences",
            id: "preferences",
            data: { locale: "ur" },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    const prefs = await PreferencesRepository.get();
    expect(prefs.locale).toBe("en");
    expect(hasPendingPreferenceChanges()).toBe(false);
  });

  it("omits pristine typed defaults from the first push", async () => {
    await runSync(user);
    // Empty guest defaults must not push — avoids LWW-clobbering cloud qaza/prefs.
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("pushes touched favorites, bookmarks, and tasbeeh blobs", async () => {
    await writeJSON(DB_KEYS.duaFavorites, ["d1"]);
    await writeJSON(DB_KEYS.duaFavoritesUpdatedAt, "2026-07-03T12:00:00.000Z");
    await writeJSON(DB_KEYS.duroodFavorites, ["r1"]);
    await writeJSON(DB_KEYS.duroodFavoritesUpdatedAt, "2026-07-03T12:00:00.000Z");
    await writeJSON(DB_KEYS.nameFavorites, ["n1"]);
    await writeJSON(DB_KEYS.nameFavoritesUpdatedAt, "2026-07-03T12:00:00.000Z");
    await QuranRepository.toggleBookmark(2, 255);
    await HadithRepository.toggleBookmark({
      id: "bukhari:1",
      collection: "bukhari",
      number: 1,
    });
    await writeJSON(DB_KEYS.customTasbeeh, {
      t1: {
        id: "t1",
        title: "SubhanAllah",
        description: "",
        target: 33,
        count: 0,
        createdAt: "2026-07-03T00:00:00.000Z",
        updatedAt: "2026-07-03T00:00:00.000Z",
      },
    });
    await writeJSON(DB_KEYS.customTasbeehUpdatedAt, "2026-07-03T12:00:00.000Z");

    await runSync(user);
    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(pushed).toBeDefined();
    const entities = new Set(pushed.map((r) => r.entity));
    expect(entities).toContain("dua_favorites");
    expect(entities).toContain("durood_favorites");
    expect(entities).toContain("name_favorites");
    expect(entities).toContain("quran_bookmarks");
    expect(entities).toContain("hadith_bookmarks");
    expect(entities).toContain("custom_tasbeeh");
  });

  it("round-trips pulled dua favorites, bookmarks, last-read and tasbeeh", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "dua_favorites",
            id: "dua_favorites",
            data: { order: ["d1", "d2"] },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "quran_bookmarks",
            id: "quran_bookmarks",
            data: {
              bookmarks: [
                { id: "qbm1", surah: 2, ayah: 255, createdAt: "2026-07-03T00:00:00.000Z" },
              ],
            },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "quran_last_read",
            id: "quran_last_read",
            data: { surah: 18, ayah: 10, updatedAt: "2026-07-04T00:00:00.000Z" },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "hadith_bookmarks",
            id: "hadith_bookmarks",
            data: {
              bookmarks: [
                {
                  id: "hbm1",
                  hadithId: "bukhari:1",
                  collection: "bukhari",
                  number: "1",
                  createdAt: "2026-07-03T00:00:00.000Z",
                },
              ],
            },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "custom_tasbeeh",
            id: "custom_tasbeeh",
            data: {
              items: [
                {
                  id: "t1",
                  title: "Test",
                  description: "",
                  target: 33,
                  count: 5,
                  createdAt: "2026-07-03T00:00:00.000Z",
                  updatedAt: "2026-07-03T00:00:00.000Z",
                },
              ],
            },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect((await readDuaFavoritesBlob()).order).toEqual(["d1", "d2"]);
    expect(await QuranRepository.getBookmarks()).toHaveLength(1);
    expect((await QuranRepository.getLastRead())?.surah).toBe(18);
    expect(await HadithRepository.getBookmarks()).toHaveLength(1);
    expect((await readCustomTasbeehBlob()).items).toHaveLength(1);
  });

  it("union-merges older remote dua favorites into newer local order", async () => {
    await applyRemoteDuaFavorites(["local"], "2026-07-04T12:00:00.000Z");
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "dua_favorites",
            id: "dua_favorites",
            data: { order: ["old"] },
            updatedAt: "2026-07-04T06:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect((await readDuaFavoritesBlob()).order).toEqual(["local", "old"]);
    // "local" is missing from the server copy: the union is stamped now so the
    // next push carries it (it pushed "local" at 12:00, but the server kept "old").
    expect(((await readDuaFavoritesBlob()).updatedAt ?? "") > "2026-07-04T12:00:00.000Z").toBe(
      true,
    );
  });

  it("pushes newly-synced blob entities (fasting, learning progress, qaza schedule)", async () => {
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted" });
    await writeJSON(DB_KEYS.salahGuideProgress, ["intro"]);
    await writeJSON(DB_KEYS.qazaSchedule, { targets: { fajr: 3 } });

    await runSync(user);

    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    const entities = new Set(pushed.map((r) => r.entity));
    expect(entities).toContain("fasting");
    expect(entities).toContain("salah_guide_progress");
    expect(entities).toContain("qaza_schedule");
    // An untouched blob entity must not be pushed (can't clobber another device).
    expect(entities).not.toContain("hifz");
  });

  it("round-trips a pulled blob entity into local storage", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "fasting",
            id: "fasting",
            data: { value: { "2026-03-10": "exempt" } },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "learn_dua_progress",
            id: "learn_dua_progress",
            data: { value: ["morning"] },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({ "2026-03-10": "exempt" });
    expect(await readJSON(DB_KEYS.learnDuaProgress, null)).toEqual(["morning"]);
  });

  it("union-merges fasting days when local is newer than a remote sibling key", async () => {
    // Establish local fasting content stamped at a late time via a first sync.
    await writeJSON(DB_KEYS.fasting, { local: "fasted" });
    await runSync(user);
    mockPush.mockResolvedValue(pushResult());
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "fasting",
            id: "fasting",
            data: { value: { old: "missed" } },
            updatedAt: "2000-01-01T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({
      old: "missed",
      local: "fasted",
    });
  });

  it("emits then clears local deletion tombstones after a successful push", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "maghrib",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T10:00:00.000Z",
      source: "manual",
    });
    await PrayerRepository.remove("maghrib", "2026-07-03"); // records a tombstone

    await runSync(user);

    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(pushed.some((r) => r.deletedAt && r.id === "maghrib::2026-07-03")).toBe(true);
    expect(await TombstoneRepository.getAll()).toHaveLength(0);
  });

  it("keeps local deletion tombstones when pull fails after a successful push", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "isha",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T10:00:00.000Z",
      source: "manual",
    });
    await PrayerRepository.remove("isha", "2026-07-03");

    mockPull.mockRejectedValueOnce(new Error("network down"));

    await expect(runSync(user)).rejects.toThrow("network down");

    expect(mockPush).toHaveBeenCalled();
    expect(await TombstoneRepository.getAll()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity: "prayer_logs", id: "isha::2026-07-03" }),
      ]),
    );
  });
});

describe("runSync applying pulled records", () => {
  const T = "2026-07-04T00:00:00.000Z";
  const record = (
    entity: string,
    data: Record<string, unknown>,
    over: Partial<SyncRecordDto> = {},
  ) => ({ entity, id: entity, data, updatedAt: T, ...over }) as SyncRecordDto;

  async function pull(...changes: SyncRecordDto[]) {
    mockPull.mockResolvedValue(pullResult({ changes }));
    return runSync(user);
  }

  it("applies zikr progress and ignores a zikr deletion", async () => {
    await pull(
      record("zikr_progress", {
        id: "zp",
        zikrId: "z1",
        date: "2026-07-03",
        count: 4,
        target: 10,
        completed: false,
        updatedAt: T,
      }),
      record("zikr_progress", { zikrId: "z2", date: "2026-07-03" }, { deletedAt: T }),
    );
    expect((await ZikrRepository.getProgress("z1", "2026-07-03"))?.count).toBe(4);
    expect(await ZikrRepository.getAll()).toHaveLength(1);
  });

  it("applies qaza counters and the roza counter, skipping unknown ids", async () => {
    await pull(
      record("qaza_entries", { remaining: 3, completed: 1 }, { id: "asr" }),
      record("qaza_entries", { remaining: 2, estimatedMissed: 30 }, { id: "roza" }),
      record("qaza_entries", {}, { id: "roza-legacy" }),
      record("qaza_entries", {}, { id: "witr" }),
    );
    expect(await QazaRepository.getCounter("asr")).toMatchObject({ remaining: 3, completed: 1 });
    expect(await QazaRepository.getRoza()).toMatchObject({
      remaining: 2,
      completed: 0,
      estimatedMissed: 30,
    });
  });

  it("ignores qaza numbers from a build that syncs the op log (D78)", async () => {
    await QazaRepository.setCounter("asr", 1, 0);
    await pull(record("qaza_entries", { remaining: 9, completed: 4, ops: 1 }, { id: "asr" }));
    expect(await QazaRepository.getCounter("asr")).toMatchObject({ remaining: 1, completed: 0 });
  });

  it("defaults missing qaza counts to zero", async () => {
    await pull(
      record("qaza_entries", {}, { id: "isha" }),
      record("qaza_entries", {}, { id: "roza" }),
    );
    expect(await QazaRepository.getCounter("isha")).toMatchObject({ remaining: 0, completed: 0 });
    expect((await QazaRepository.getRoza()).estimatedMissed).toBeUndefined();
  });

  it("applies durood and name favorites", async () => {
    await pull(
      record("durood_favorites", { order: ["d1"] }),
      record("name_favorites", { order: ["n1"] }),
    );
    expect((await readDuroodFavoritesBlob()).order).toEqual(["d1"]);
    expect((await readNameFavoritesBlob()).order).toEqual(["n1"]);
  });

  it("uses favorite ids as the order when no order is sent", async () => {
    await pull(record("favorites", { ids: ["z1", "z2"] }));
    expect(await PreferencesRepository.get()).toMatchObject({
      favoriteZikrIds: ["z1", "z2"],
      favoriteZikrOrder: ["z1", "z2"],
    });
  });

  it("treats malformed list payloads as empty", async () => {
    await pull(
      record("favorites", { ids: "nope" }),
      record("dua_favorites", { order: "nope" }),
      record("durood_favorites", {}),
      record("name_favorites", {}),
      record("quran_bookmarks", {}),
      record("hadith_bookmarks", {}),
      record("custom_tasbeeh", {}),
    );
    expect((await PreferencesRepository.get()).favoriteZikrIds).toEqual([]);
    expect(await QuranRepository.getBookmarks()).toEqual([]);
    expect(await HadithRepository.getBookmarks()).toEqual([]);
    expect((await readCustomTasbeehBlob()).items).toEqual([]);
  });

  it("ignores deletions of blob-like typed entities", async () => {
    const deleted = { deletedAt: T };
    await pull(
      record("dua_favorites", { order: ["x"] }, deleted),
      record("durood_favorites", { order: ["x"] }, deleted),
      record("name_favorites", { order: ["x"] }, deleted),
      record("quran_bookmarks", { bookmarks: [{ surah: 1, ayah: 1 }] }, deleted),
      record("quran_last_read", { surah: 1, ayah: 1 }, deleted),
      record("hadith_bookmarks", { bookmarks: [{ hadithId: "x" }] }, deleted),
      record("custom_tasbeeh", { items: [{ id: "x" }] }, deleted),
    );
    expect((await readDuaFavoritesBlob()).order).toEqual([]);
    expect(await QuranRepository.getLastRead()).toBeNull();
  });

  it("ignores a last-read position without numbers and stamps one without its own time", async () => {
    await pull(record("quran_last_read", { surah: "x", ayah: 1 }));
    expect(await QuranRepository.getLastRead()).toBeNull();

    await pull(record("quran_last_read", { surah: 2, ayah: 3 }));
    expect(await QuranRepository.getLastRead()).toEqual({ surah: 2, ayah: 3, updatedAt: T });
  });

  it("skips a prayer deletion that lacks its prayer and date", async () => {
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "fajr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: T,
      source: "manual",
    });
    await pull(record("prayer_logs", {}, { deletedAt: T }));
    expect(await PrayerRepository.getAll()).toHaveLength(1);
  });
});

describe("runSync session and store refresh", () => {
  afterEach(() => jest.restoreAllMocks());

  it("pulls later pages with the token a refresh persisted during an earlier page", async () => {
    jest
      .spyOn(SessionStore, "get")
      .mockResolvedValueOnce(user)
      .mockResolvedValue({ ...user, accessToken: "rotated" });
    mockPull
      .mockResolvedValueOnce(pullResult({ nextCursor: "c1" }))
      .mockResolvedValueOnce(pullResult());

    await runSync(user);

    expect(mockPull.mock.calls.map((call) => call[0])).toEqual(["access", "rotated"]);
  });

  it("keeps the cursors a reset handled during the sync cleared", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      lastSyncedAt: "2026-07-01T00:00:00.000Z",
      pullVersion: SYNC_PULL_VERSION,
    });
    mockPull.mockImplementation(async () => {
      // "Reset app data" finished while this sync was on the network.
      await markResetHandled(user.userId, "2026-07-03T12:00:00.000Z");
      return pullResult({ serverTime: "2026-07-04T00:00:00.000Z" });
    });

    await runSync(user);

    const meta = await readSyncMetadata();
    expect(meta).toMatchObject({
      accountId: user.userId,
      lastResetAt: "2026-07-03T12:00:00.000Z",
      lastPulled: 0,
    });
    expect(meta.lastSyncedAt).toBeUndefined();
    expect(meta.pullVersion).toBeUndefined();
  });

  it("keeps a handled reset another writer stored while the sync ran", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      lastSyncedAt: "2026-07-01T00:00:00.000Z",
      pullVersion: SYNC_PULL_VERSION,
      lastResetAt: "2026-06-01T00:00:00.000Z",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "data_reset",
            id: "data_reset",
            data: {},
            updatedAt: "2026-06-01T00:00:00.000Z",
          } as unknown as SyncRecordDto,
        ],
        serverTime: "2026-07-04T00:00:00.000Z",
      }),
    );

    await runSync(user);

    expect(mockWipeLocalDeviceData).not.toHaveBeenCalled();
    await expect(readSyncMetadata()).resolves.toMatchObject({
      lastSyncedAt: "2026-07-04T00:00:00.000Z",
      lastResetAt: "2026-06-01T00:00:00.000Z",
    });
  });

  it("pulls with the token persisted by a refresh during push", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValueOnce({ ...user, accessToken: "rotated" });
    await runSync(user);
    expect(mockPull).toHaveBeenCalledWith("rotated", undefined, { limit: SYNC_PULL_PAGE_SIZE });
  });

  it("reloads the Qur'an and tasbeeh stores when they are live", async () => {
    const quranLoad = jest.fn(async () => {});
    const tasbeehLoad = jest.fn(async () => {});
    const quran = quranStore.getState();
    const tasbeeh = customTasbeehStore.getState();
    quranStore.setState({ isReady: true, load: quranLoad });
    customTasbeehStore.setState({ isReady: true, load: tasbeehLoad });

    await runSync(user);

    quranStore.setState(quran);
    customTasbeehStore.setState(tasbeeh);
    expect(quranLoad).toHaveBeenCalledTimes(1);
    expect(tasbeehLoad).toHaveBeenCalledTimes(1);
  });

  it("readSyncMetadata exposes the stored sync outcome", async () => {
    await runSync(user);
    await expect(readSyncMetadata()).resolves.toMatchObject({
      lastSyncedAt: "2026-07-04T00:00:00.000Z",
      lastPulled: 0,
      lastConflicts: 0,
    });
  });
});

describe("runSync — sync cursors are per account", () => {
  const OLD_CURSOR = "2026-07-01T00:00:00.000Z";

  async function seedCursorsFor(accountId: string | undefined) {
    await writeJSON(DB_KEYS.syncMetadata, {
      ...(accountId ? { accountId } : {}),
      privacyCleanup: 1,
      // A cursor of the current pull version (an older one gets a full pull once).
      pullVersion: SYNC_PULL_VERSION,
      lastSyncedAt: OLD_CURSOR,
      lastPushedAt: "2999-01-01T00:00:00.000Z",
    });
    await writeJSON(DB_KEYS.blobSyncState, { fasting: { hash: "h", updatedAt: OLD_CURSOR } });
    await writeJSON(DB_KEYS.blobSyncHold, { quran_notes: { value: {}, updatedAt: OLD_CURSOR } });
    await writeJSON(DB_KEYS.vaultSyncState, {
      enabled: true,
      inbox: { vault_debts: { value: { ct: "x" }, updatedAt: OLD_CURSOR } },
    });
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "fajr",
      date: "2026-06-01",
      status: "completed",
      updatedAt: "2026-06-01T05:00:00.000Z",
      source: "manual",
    });
  }

  it("does a full push + pull after signing in to a different account", async () => {
    await seedCursorsFor("someone-else");

    await runSync(user);

    // Full pull (no `since`) and the old row is offered to the new account.
    expect(mockPull).toHaveBeenCalledWith("access", undefined, { limit: SYNC_PULL_PAGE_SIZE });
    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(pushed.some((r) => r.entity === "prayer_logs")).toBe(true);
    expect(await readJSON(DB_KEYS.blobSyncHold, null)).toBeNull();
    const fingerprints = await readJSON<Record<string, unknown>>(DB_KEYS.blobSyncState, {});
    expect(fingerprints.fasting).toBeUndefined();
    // The other account's parked vault ciphertext is dropped; the opt-in stays.
    await expect(readJSON(DB_KEYS.vaultSyncState, null)).resolves.toEqual({
      enabled: true,
      inbox: {},
    });
    await expect(readSyncMetadata()).resolves.toMatchObject({ accountId: user.userId });
  });

  it("keeps the cursors of the same account", async () => {
    await seedCursorsFor(user.userId);

    await runSync(user);

    expect(mockPull).toHaveBeenCalledWith("access", OLD_CURSOR, { limit: SYNC_PULL_PAGE_SIZE });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("adopts cursors written before they were tagged with an account", async () => {
    await seedCursorsFor(undefined);

    await runSync(user);

    expect(mockPull).toHaveBeenCalledWith("access", OLD_CURSOR, { limit: SYNC_PULL_PAGE_SIZE });
    await expect(readSyncMetadata()).resolves.toMatchObject({ accountId: user.userId });
  });
});

describe("runSync — D46 private fields never leave the device in plaintext", () => {
  const EXCUSED_LOG = {
    id: "p-ex",
    prayerId: "dhuhr" as const,
    date: "2026-06-02",
    status: "pending" as const,
    isExcused: true,
    excusedReason: "hayd" as const,
    updatedAt: "2026-06-02T05:00:00.000Z",
    source: "manual" as const,
  };

  async function seedPrivate() {
    await PrayerRepository.upsertLog(EXCUSED_LOG);
    await PreferencesRepository.update({
      activeExcusedReason: "hayd",
      updatedAt: "2026-06-02T06:00:00.000Z",
    });
    await writeJSON(DB_KEYS.khushuJournal, {
      "2026-06-01:fajr": { id: "k", date: "2026-06-01", note: "private reflection" },
    });
  }

  function pushedPayload(): string {
    return JSON.stringify(mockPush.mock.calls.flatMap((call) => call[1] as SyncRecordDto[]));
  }

  it("pushes no excused reason, no khushu journal and only rounded coordinates", async () => {
    await seedPrivate();
    await writeJSON(DB_KEYS.location, {
      latitude: 24.894812,
      longitude: 91.871534,
      label: "Sylhet",
      method: "Karachi",
      madhab: "hanafi",
      source: "gps",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });

    await runSync(user);

    const payload = pushedPayload();
    expect(payload).not.toContain("hayd");
    expect(payload).not.toContain("activeExcusedReason");
    expect(payload).not.toContain("private reflection");
    expect(payload).not.toContain("24.894812");
    const records = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(records.find((r) => r.entity === "prayer_logs")?.data).toMatchObject({
      isExcused: true,
    });
    expect(records.find((r) => r.entity === "location")?.data).toMatchObject({
      value: { latitude: 24.89, longitude: 91.87 },
    });
    // The device keeps its exact fix and its private data.
    await expect(readJSON(DB_KEYS.location, null)).resolves.toMatchObject({ latitude: 24.894812 });
    await expect(PreferencesRepository.get()).resolves.toMatchObject({
      activeExcusedReason: "hayd",
    });
  });

  it("re-pushes old records once without their plaintext", async () => {
    await seedPrivate();
    // A device that already synced before D46: the watermark is past every record.
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      lastPushedAt: "2026-07-01T00:00:00.000Z",
      lastSyncedAt: "2026-07-01T00:00:00.000Z",
    });

    await runSync(user);

    const first = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(first.map((r) => r.entity).sort()).toEqual(["prayer_logs", "preferences"]);
    expect(first.find((r) => r.entity === "prayer_logs")?.updatedAt).toBe(EXCUSED_LOG.updatedAt);
    expect(JSON.stringify(first)).not.toContain("hayd");
    await expect(readSyncMetadata()).resolves.toMatchObject({ privacyCleanup: 1 });

    mockPush.mockClear();
    await runSync(user);
    // Only new edits go now (the active period carries today's logs forward).
    const second = (mockPush.mock.calls[0]?.[1] as SyncRecordDto[] | undefined) ?? [];
    expect(second.map((r) => r.entity)).not.toContain("preferences");
    expect(second.some((r) => r.id === "dhuhr::2026-06-02")).toBe(false);
    expect(JSON.stringify(second)).not.toContain("hayd");
  });

  it("never applies a plaintext excused period pulled from the server", async () => {
    await PreferencesRepository.update({
      activeExcusedReason: null,
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "preferences",
            id: "preferences",
            data: { activeExcusedReason: "hayd", locale: "ur" },
            updatedAt: "2026-06-05T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    const prefs = await PreferencesRepository.get();
    expect(prefs.locale).toBe("ur");
    expect(prefs.activeExcusedReason).toBeNull();
  });

  it("keeps this device's excused reason when the pulled log has none", async () => {
    await PrayerRepository.upsertLog(EXCUSED_LOG);
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "prayer_logs",
            id: "dhuhr::2026-06-02",
            data: {
              ...EXCUSED_LOG,
              excusedReason: undefined,
              notes: "edited elsewhere",
              updatedAt: "2026-06-03T00:00:00.000Z",
            },
            updatedAt: "2026-06-03T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    await expect(PrayerRepository.getLog("dhuhr", "2026-06-02")).resolves.toMatchObject({
      excusedReason: "hayd",
      notes: "edited elsewhere",
    });
  });
});

describe("runSync — pull cursor", () => {
  const OLD_CURSOR = "2026-07-01T00:00:00.000Z";
  const PAGE = { limit: SYNC_PULL_PAGE_SIZE };

  const prayerLog = (date: string, updatedAt: string, status = "completed") =>
    ({
      entity: "prayer_logs",
      id: `fajr::${date}`,
      data: { id: `r-${date}`, prayerId: "fajr", date, status, updatedAt, source: "sync" },
      updatedAt,
    }) as SyncRecordDto;
  const resetMarker = (updatedAt: string) =>
    ({
      entity: "data_reset",
      id: "data_reset",
      data: { resetAt: updatedAt },
      updatedAt,
    }) as unknown as SyncRecordDto;

  /** Metadata as a build from before the server change cursor left it. */
  async function seedLegacyCursor() {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      lastSyncedAt: OLD_CURSOR,
      lastPushedAt: "2999-01-01T00:00:00.000Z",
    });
  }

  async function seedCurrentCursor(extra: Record<string, unknown> = {}) {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      pullVersion: SYNC_PULL_VERSION,
      lastSyncedAt: OLD_CURSOR,
      lastPushedAt: "2999-01-01T00:00:00.000Z",
      ...extra,
    });
  }

  it("sends the server time of the last pull as `since`, never a local clock", async () => {
    mockPull.mockResolvedValue(pullResult({ serverTime: "2026-07-04T10:00:00.000Z" }));
    await runSync(user);
    expect(mockPull).toHaveBeenLastCalledWith("access", undefined, PAGE);

    mockPull.mockResolvedValue(pullResult({ serverTime: "2026-07-04T11:00:00.000Z" }));
    await runSync(user);

    expect(mockPull).toHaveBeenLastCalledWith("access", "2026-07-04T10:00:00.000Z", PAGE);
    await expect(readSyncMetadata()).resolves.toMatchObject({
      lastSyncedAt: "2026-07-04T11:00:00.000Z",
      pullVersion: SYNC_PULL_VERSION,
    });
  });

  it("does one full pull for a cursor written before the server change cursor", async () => {
    await seedLegacyCursor();
    // A log edited offline before OLD_CURSOR and pushed after it: the old
    // `updatedAt > since` filter never delivered it to this device.
    mockPull.mockResolvedValue(
      pullResult({
        changes: [prayerLog("2026-06-20", "2026-06-20T05:10:00.000Z")],
        serverTime: "2026-07-05T00:00:00.000Z",
      }),
    );

    await runSync(user);

    expect(mockPull).toHaveBeenCalledTimes(1);
    expect(mockPull).toHaveBeenCalledWith("access", undefined, PAGE);
    await expect(PrayerRepository.getLog("fajr", "2026-06-20")).resolves.toMatchObject({
      status: "completed",
    });

    // Once: the next sync is a normal delta pull from the new cursor.
    mockPull.mockResolvedValue(pullResult({ serverTime: "2026-07-05T01:00:00.000Z" }));
    await runSync(user);
    expect(mockPull).toHaveBeenLastCalledWith("access", "2026-07-05T00:00:00.000Z", PAGE);
  });

  it("keeps the old cursor when the one-time full pull fails, and retries it", async () => {
    await seedLegacyCursor();
    mockPull.mockRejectedValueOnce(new Error("network down"));

    await expect(runSync(user)).rejects.toThrow("network down");
    await expect(readSyncMetadata()).resolves.toMatchObject({ lastSyncedAt: OLD_CURSOR });
    await expect(readSyncMetadata()).resolves.not.toHaveProperty("pullVersion");

    await runSync(user);
    expect(mockPull).toHaveBeenLastCalledWith("access", undefined, PAGE);
  });

  it("re-applying a full pull changes nothing (the merge is idempotent)", async () => {
    await PrayerRepository.upsertLog({
      id: "local-newer",
      prayerId: "fajr",
      date: "2026-06-21",
      status: "completed",
      updatedAt: "2026-06-25T00:00:00.000Z",
      source: "manual",
    });
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted" });
    const changes: SyncRecordDto[] = [
      prayerLog("2026-06-20", "2026-06-20T05:10:00.000Z"),
      // Older than the local log of that day: local wins.
      prayerLog("2026-06-21", "2026-06-21T05:00:00.000Z", "missed"),
      // A deletion older than the local log of that day: local wins too.
      {
        entity: "prayer_logs",
        id: "fajr::2026-06-21",
        data: { prayerId: "fajr", date: "2026-06-21" },
        updatedAt: "2026-06-22T00:00:00.000Z",
        deletedAt: "2026-06-22T00:00:00.000Z",
      },
      {
        entity: "qaza_entries",
        id: "asr",
        data: { remaining: 3, completed: 1 },
        updatedAt: "2026-06-20T00:00:00.000Z",
      },
      {
        entity: "fasting",
        id: "fasting",
        data: { value: { "2026-03-02": "missed" } },
        updatedAt: "2026-06-20T00:00:00.000Z",
      },
      {
        entity: "dua_favorites",
        id: "dua_favorites",
        data: { order: ["d1"] },
        updatedAt: "2026-06-20T00:00:00.000Z",
      },
    ];
    mockPull.mockResolvedValue(pullResult({ changes }));

    async function snapshot() {
      return {
        logs: (await PrayerRepository.getAll()).sort((a, b) => a.date.localeCompare(b.date)),
        qaza: await QazaRepository.getCounter("asr"),
        fasting: await readJSON(DB_KEYS.fasting, null),
        duaFavorites: await readDuaFavoritesBlob(),
        tombstones: await TombstoneRepository.getAll(),
      };
    }

    await runSync(user);
    const first = await snapshot();
    // A second full pull of the same records (the one-time re-pull of a device
    // that already had them all).
    await writeJSON(DB_KEYS.syncMetadata, {
      ...(await readSyncMetadata()),
      pullVersion: undefined,
    });
    await runSync(user);

    expect(mockPull).toHaveBeenLastCalledWith("access", undefined, PAGE);
    expect(await snapshot()).toEqual(first);
    expect(first.logs.map((log) => [log.date, log.status])).toEqual([
      ["2026-06-20", "completed"],
      ["2026-06-21", "completed"],
    ]);
    expect(first.fasting).toEqual({ "2026-03-01": "fasted", "2026-03-02": "missed" });
    // Applying remote records never queues deletions to push back.
    expect(first.tombstones).toEqual([]);
  });

  it("keeps a local log written after a pulled deletion of it", async () => {
    await PrayerRepository.upsertLog({
      id: "relogged",
      prayerId: "asr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T12:00:00.000Z",
      source: "manual",
    });
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "prayer_logs",
            id: "asr::2026-07-03",
            data: { prayerId: "asr", date: "2026-07-03" },
            updatedAt: "2026-07-03T11:00:00.000Z",
            deletedAt: "2026-07-03T11:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    await expect(PrayerRepository.getLog("asr", "2026-07-03")).resolves.toMatchObject({
      id: "relogged",
    });
  });

  describe("reset marker", () => {
    it("does not wipe again for a reset from before the old cursor during the full pull", async () => {
      await seedLegacyCursor();
      await PrayerRepository.upsertLog({
        id: "mine",
        prayerId: "isha",
        date: "2026-07-02",
        status: "completed",
        updatedAt: "2026-07-02T19:00:00.000Z",
        source: "manual",
      });
      mockPull.mockResolvedValue(
        pullResult({
          changes: [
            // Reset on 2026-06-15, before OLD_CURSOR: this device handled it then.
            resetMarker("2026-06-15T00:00:00.000Z"),
            // Superseded by that reset: must stay dead.
            prayerLog("2026-06-10", "2026-06-10T05:00:00.000Z"),
            // Written after the reset: applies.
            prayerLog("2026-06-20", "2026-06-20T05:00:00.000Z"),
          ],
        }),
      );

      await runSync(user);

      expect(mockWipeLocalDeviceData).not.toHaveBeenCalled();
      await expect(PrayerRepository.getLog("isha", "2026-07-02")).resolves.toBeDefined();
      await expect(PrayerRepository.getLog("fajr", "2026-06-10")).resolves.toBeUndefined();
      await expect(PrayerRepository.getLog("fajr", "2026-06-20")).resolves.toBeDefined();
      await expect(readSyncMetadata()).resolves.toMatchObject({
        lastResetAt: "2026-06-15T00:00:00.000Z",
      });
    });

    it("still wipes for a reset newer than the old cursor during the full pull", async () => {
      await seedLegacyCursor();
      mockPull.mockResolvedValue(
        pullResult({ changes: [resetMarker("2026-07-02T00:00:00.000Z")] }),
      );

      await runSync(user);

      expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);
      await expect(readSyncMetadata()).resolves.toMatchObject({
        lastResetAt: "2026-07-02T00:00:00.000Z",
      });
    });

    it("wipes once when the server sends the same marker again (overlap)", async () => {
      await seedCurrentCursor();
      const marker = resetMarker("2026-07-03T00:00:00.000Z");
      mockPull.mockResolvedValue(pullResult({ changes: [marker] }));

      await runSync(user);
      expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);

      // The next pull is inside the server's overlap: the marker comes again,
      // along with a tombstone it superseded and a record written after it.
      await PrayerRepository.upsertLog({
        id: "after-reset",
        prayerId: "fajr",
        date: "2026-07-04",
        status: "completed",
        updatedAt: "2026-07-04T05:00:00.000Z",
        source: "manual",
      });
      mockPull.mockResolvedValue(
        pullResult({
          changes: [
            marker,
            {
              entity: "fasting",
              id: "fasting",
              data: {},
              updatedAt: marker.updatedAt,
              deletedAt: marker.updatedAt,
            },
          ],
        }),
      );
      await writeJSON(DB_KEYS.fasting, { "2026-07-04": "fasted" });

      await runSync(user);

      expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);
      await expect(PrayerRepository.getLog("fajr", "2026-07-04")).resolves.toBeDefined();
      await expect(readJSON(DB_KEYS.fasting, null)).resolves.toEqual({ "2026-07-04": "fasted" });
    });

    it("wipes again for a newer reset", async () => {
      await seedCurrentCursor({ lastResetAt: "2026-07-03T00:00:00.000Z" });
      mockPull.mockResolvedValue(
        pullResult({ changes: [resetMarker("2026-07-05T00:00:00.000Z")] }),
      );

      await runSync(user);

      expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);
      await expect(readSyncMetadata()).resolves.toMatchObject({
        lastResetAt: "2026-07-05T00:00:00.000Z",
      });
    });
  });

  describe("paging", () => {
    it("pulls every page, then stores the pull's server time", async () => {
      await seedCurrentCursor();
      mockPull
        .mockResolvedValueOnce(
          pullResult({
            changes: [prayerLog("2026-07-01", "2026-07-01T05:00:00.000Z")],
            serverTime: "2026-07-06T00:00:00.000Z",
            nextCursor: "c1",
          }),
        )
        .mockResolvedValueOnce(
          pullResult({
            changes: [prayerLog("2026-07-02", "2026-07-02T05:00:00.000Z")],
            serverTime: "2026-07-06T00:00:00.000Z",
            nextCursor: "c2",
          }),
        )
        .mockResolvedValueOnce(
          pullResult({
            changes: [prayerLog("2026-07-03", "2026-07-03T05:00:00.000Z")],
            serverTime: "2026-07-06T00:00:00.000Z",
          }),
        );

      const result = await runSync(user);

      expect(mockPull.mock.calls).toEqual([
        ["access", OLD_CURSOR, PAGE],
        ["access", undefined, { ...PAGE, cursor: "c1" }],
        ["access", undefined, { ...PAGE, cursor: "c2" }],
      ]);
      expect(result).toMatchObject({ status: "ok", pulled: 3 });
      expect(await PrayerRepository.getAll()).toHaveLength(3);
      await expect(readSyncMetadata()).resolves.toMatchObject({
        lastSyncedAt: "2026-07-06T00:00:00.000Z",
        lastPulled: 3,
      });
    });

    it("applies a reset marker across pages: records it supersedes on an earlier page are dropped", async () => {
      await seedCurrentCursor();
      mockPull
        .mockResolvedValueOnce(
          pullResult({
            changes: [
              prayerLog("2026-07-01", "2026-07-01T05:00:00.000Z"),
              prayerLog("2026-07-05", "2026-07-05T05:00:00.000Z"),
            ],
            nextCursor: "c1",
          }),
        )
        .mockResolvedValueOnce(pullResult({ changes: [resetMarker("2026-07-04T00:00:00.000Z")] }));

      await runSync(user);

      expect(mockWipeLocalDeviceData).toHaveBeenCalledTimes(1);
      const logs = await PrayerRepository.getAll();
      expect(logs.map((log) => log.date)).toEqual(["2026-07-05"]);
    });

    it("gives up on a server that never ends the pull", async () => {
      mockPull.mockResolvedValue(pullResult({ nextCursor: "again" }));

      await expect(runSync(user)).rejects.toThrow("Cloud sync pull did not finish");

      expect(mockPull.mock.calls.length).toBeGreaterThan(1_000);
      await expect(readSyncMetadata()).resolves.not.toHaveProperty("lastSyncedAt");
    });

    it("does not advance the cursor or apply anything when a later page fails", async () => {
      await seedCurrentCursor();
      mockPull
        .mockResolvedValueOnce(
          pullResult({
            changes: [prayerLog("2026-07-01", "2026-07-01T05:00:00.000Z")],
            serverTime: "2026-07-06T00:00:00.000Z",
            nextCursor: "c1",
          }),
        )
        .mockRejectedValueOnce(new Error("network down"));

      await expect(runSync(user)).rejects.toThrow("network down");

      await expect(readSyncMetadata()).resolves.toMatchObject({ lastSyncedAt: OLD_CURSOR });
      expect(await PrayerRepository.getAll()).toHaveLength(0);
    });
  });
});

describe("runSync — chunked push", () => {
  async function seedLogs(count: number) {
    for (let index = 0; index < count; index += 1) {
      const day = new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
      await PrayerRepository.upsertLog({
        id: `p${index}`,
        prayerId: "fajr",
        date: day,
        status: "completed",
        updatedAt: "2026-07-03T05:00:00.000Z",
        source: "manual",
      });
    }
  }

  it("splits a large first push into requests the API accepts and adds the results up", async () => {
    await seedLogs(SYNC_PUSH_CHUNK_RECORDS * 2 + 50);
    const conflict = {
      entity: "qaza_entries",
      id: "fajr",
      data: { prayerId: "fajr", remaining: 1, completed: 0 },
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
    } as SyncRecordDto;
    mockPush.mockImplementation(async (_token, records) =>
      pushResult({
        accepted: records.length,
        conflicts: mockPush.mock.calls.length === 2 ? [conflict] : [],
      }),
    );

    const result = await runSync(user);

    const sizes = mockPush.mock.calls.map((call) => (call[1] as SyncRecordDto[]).length);
    expect(sizes).toEqual([SYNC_PUSH_CHUNK_RECORDS, SYNC_PUSH_CHUNK_RECORDS, 50]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(500);
    const ids = mockPush.mock.calls.flatMap((call) =>
      (call[1] as SyncRecordDto[]).map((r) => r.id),
    );
    expect(new Set(ids).size).toBe(SYNC_PUSH_CHUNK_RECORDS * 2 + 50);
    expect(result).toMatchObject({
      status: "ok",
      pushed: SYNC_PUSH_CHUNK_RECORDS * 2 + 50,
      conflicts: 1,
    });
    // The conflict from the middle chunk was applied.
    expect((await QazaRepository.getCounter("fajr")).remaining).toBe(1);
  });

  it("keeps the push watermark when a later chunk fails, so everything is sent again", async () => {
    await seedLogs(SYNC_PUSH_CHUNK_RECORDS + 1);
    mockPush
      .mockResolvedValueOnce(pushResult({ accepted: SYNC_PUSH_CHUNK_RECORDS }))
      .mockRejectedValueOnce(new Error("429"));

    await expect(runSync(user)).rejects.toThrow("429");
    expect(mockPull).not.toHaveBeenCalled();
    await expect(readSyncMetadata()).resolves.not.toHaveProperty("lastPushedAt");

    mockPush.mockReset();
    mockPush.mockResolvedValue(pushResult());
    await runSync(user);
    const resent = mockPush.mock.calls.flatMap((call) => call[1] as SyncRecordDto[]);
    expect(resent).toHaveLength(SYNC_PUSH_CHUNK_RECORDS + 1);
  });

  it("uses the token persisted by a refresh for the chunks after the first", async () => {
    await seedLogs(SYNC_PUSH_CHUNK_RECORDS + 1);
    const get = jest
      .spyOn(SessionStore, "get")
      .mockResolvedValue({ ...user, accessToken: "rotated" });

    await runSync(user);
    get.mockRestore();

    expect(mockPush.mock.calls.map((call) => call[0])).toEqual(["access", "rotated"]);
  });

  describe("chunkPushRecords", () => {
    const record = (id: string, size: number) =>
      ({
        entity: "fasting",
        id,
        data: { value: "x".repeat(size) },
        updatedAt: "2026-07-03T05:00:00.000Z",
      }) as SyncRecordDto;

    it("returns no chunk for no records", () => {
      expect(chunkPushRecords([])).toEqual([]);
    });

    it("keeps request order and never exceeds the record count", () => {
      const records = Array.from({ length: SYNC_PUSH_CHUNK_RECORDS + 3 }, (_, i) =>
        record(`r${i}`, 1),
      );
      const chunks = chunkPushRecords(records);
      expect(chunks.map((chunk) => chunk.length)).toEqual([SYNC_PUSH_CHUNK_RECORDS, 3]);
      expect(chunks.flat()).toEqual(records);
    });

    it("cuts a chunk before it outgrows the request body", () => {
      const big = Math.floor(SYNC_PUSH_CHUNK_CHARS / 2);
      const chunks = chunkPushRecords([record("a", big), record("b", big), record("c", 10)]);
      expect(chunks.map((chunk) => chunk.map((r) => r.id))).toEqual([["a"], ["b", "c"]]);
      for (const chunk of chunks) {
        expect(JSON.stringify(chunk).length).toBeLessThanOrEqual(SYNC_PUSH_CHUNK_CHARS + 2);
      }
    });

    it("sends a record larger than the budget on its own", () => {
      const chunks = chunkPushRecords([
        record("small", 10),
        record("huge", SYNC_PUSH_CHUNK_CHARS + 1),
        record("tail", 10),
      ]);
      expect(chunks.map((chunk) => chunk.map((r) => r.id))).toEqual([
        ["small"],
        ["huge"],
        ["tail"],
      ]);
    });
  });
});

describe("runSync — server rate limit (429)", () => {
  const tooMany = (retryAfterMs?: number) =>
    Object.assign(new Error("Too many sync requests"), { status: 429, retryAfterMs });
  let waits: number[];

  beforeEach(() => {
    waits = [];
    __setSyncSleepForTests(async (ms) => {
      waits.push(ms);
    });
  });

  afterEach(() => __setSyncSleepForTests(null));

  it("waits and repeats a pull the server rate-limited", async () => {
    mockPull
      .mockRejectedValueOnce(tooMany())
      .mockRejectedValueOnce(tooMany())
      .mockResolvedValueOnce(pullResult({ serverTime: "2026-07-06T00:00:00.000Z" }));

    const result = await runSync(user);

    expect(result.status).toBe("ok");
    expect(mockPull).toHaveBeenCalledTimes(3);
    expect(waits).toEqual(SYNC_RATE_LIMIT_DELAYS_MS.slice(0, 2));
    await expect(readSyncMetadata()).resolves.toMatchObject({
      lastSyncedAt: "2026-07-06T00:00:00.000Z",
    });
  });

  it("waits as long as the server's Retry-After says", async () => {
    mockPull.mockRejectedValueOnce(tooMany(7_000)).mockResolvedValueOnce(pullResult());

    await runSync(user);

    expect(waits).toEqual([7_000]);
  });

  it("repeats a rate-limited push chunk instead of sending the whole delta again", async () => {
    await QazaRepository.setCounter("fajr", 1, 0);
    mockPush
      .mockRejectedValueOnce(tooMany(1_000))
      .mockResolvedValueOnce(pushResult({ accepted: 1 }));

    const result = await runSync(user);

    expect(result).toMatchObject({ status: "ok", pushed: 1 });
    expect(mockPush).toHaveBeenCalledTimes(2);
    expect(mockPush.mock.calls[1]?.[1]).toEqual(mockPush.mock.calls[0]?.[1]);
    expect(waits).toEqual([1_000]);
  });

  it("gives up after the last wait and leaves the cursor alone", async () => {
    mockPull.mockRejectedValue(tooMany());

    await expect(runSync(user)).rejects.toMatchObject({ status: 429 });

    expect(mockPull).toHaveBeenCalledTimes(SYNC_RATE_LIMIT_DELAYS_MS.length + 1);
    expect(waits).toEqual([...SYNC_RATE_LIMIT_DELAYS_MS]);
    await expect(readSyncMetadata()).resolves.not.toHaveProperty("lastSyncedAt");
  });

  it("does not sit out a Retry-After longer than a sync should take", async () => {
    mockPull.mockRejectedValue(tooMany(SYNC_RETRY_AFTER_MAX_MS + 1));

    await expect(runSync(user)).rejects.toMatchObject({ status: 429 });

    expect(mockPull).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it("really waits once the test sleep is removed", async () => {
    __setSyncSleepForTests(null);
    mockPull.mockRejectedValueOnce(tooMany(0)).mockResolvedValueOnce(pullResult());

    await expect(runSync(user)).resolves.toMatchObject({ status: "ok" });

    expect(mockPull).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([]);
  });

  it("waits with its own timer and loads blob sync lazily in a fresh engine", async () => {
    await jest.isolateModulesAsync(async () => {
      const endpoints = require("@/api/endpoints") as {
        syncPull: jest.Mock;
        syncPush: jest.Mock;
      };
      const engine = require("./sync-engine") as typeof import("./sync-engine");
      endpoints.syncPush.mockResolvedValue(pushResult());
      endpoints.syncPull.mockRejectedValueOnce(tooMany(0)).mockResolvedValueOnce(pullResult());

      await expect(engine.runSync(user)).resolves.toMatchObject({ status: "ok" });

      expect(endpoints.syncPull).toHaveBeenCalledTimes(2);
    });
  });

  it("does not repeat other failures", async () => {
    mockPull.mockRejectedValue(Object.assign(new Error("boom"), { status: 500 }));
    await expect(runSync(user)).rejects.toThrow("boom");
    expect(mockPull).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });
});

describe("runSync — an API from before paged pulls", () => {
  const OLD_CURSOR = "2026-07-01T00:00:00.000Z";
  const unknownLimit = () =>
    Object.assign(new Error("property limit should not exist"), { status: 400 });

  it("falls back to one unpaged pull with the cursor an older build would send", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      lastSyncedAt: OLD_CURSOR,
      lastPushedAt: "2999-01-01T00:00:00.000Z",
    });
    mockPull.mockRejectedValueOnce(unknownLimit()).mockResolvedValueOnce(
      pullResult({
        changes: [
          {
            entity: "qaza_entries",
            id: "asr",
            data: { remaining: 3, completed: 1 },
            updatedAt: "2026-07-02T00:00:00.000Z",
          },
        ],
        serverTime: "2026-07-06T00:00:00.000Z",
      }),
    );

    const result = await runSync(user);

    expect(result).toMatchObject({ status: "ok", pulled: 1 });
    expect(mockPull.mock.calls).toEqual([
      ["access", undefined, { limit: SYNC_PULL_PAGE_SIZE }],
      ["access", OLD_CURSOR],
    ]);
    expect((await QazaRepository.getCounter("asr")).remaining).toBe(3);
    // The cursor moves on, but the one-time full pull is still owed to the updated API.
    const meta = await readSyncMetadata();
    expect(meta.lastSyncedAt).toBe("2026-07-06T00:00:00.000Z");
    expect(meta.pullVersion).toBeUndefined();

    mockPull.mockResolvedValue(pullResult({ serverTime: "2026-07-07T00:00:00.000Z" }));
    await runSync(user);
    expect(mockPull).toHaveBeenLastCalledWith("access", undefined, { limit: SYNC_PULL_PAGE_SIZE });
    await expect(readSyncMetadata()).resolves.toMatchObject({ pullVersion: SYNC_PULL_VERSION });
  });

  it("falls back only once: a second 400 is the sync's error", async () => {
    mockPull.mockRejectedValue(unknownLimit());
    await expect(runSync(user)).rejects.toMatchObject({ status: 400 });
    expect(mockPull).toHaveBeenCalledTimes(2);
  });

  it("does not fall back in the middle of a paged pull", async () => {
    mockPull
      .mockResolvedValueOnce(pullResult({ nextCursor: "c1" }))
      .mockRejectedValueOnce(unknownLimit());
    await expect(runSync(user)).rejects.toMatchObject({ status: 400 });
    expect(mockPull).toHaveBeenCalledTimes(2);
  });
});

describe("runSync — sync's own writes vs local edits (MOB-Q-20)", () => {
  const pulledLog: SyncRecordDto = {
    entity: "prayer_logs",
    id: "dhuhr::2026-07-03",
    data: {
      id: "x",
      prayerId: "dhuhr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T13:00:00.000Z",
      source: "sync",
    },
    updatedAt: "2026-07-03T13:00:00.000Z",
  };

  beforeEach(() => __resetTrackingChangesForTests());
  afterEach(() => jest.restoreAllMocks());

  it("applying pulled records does not ask for another sync", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          pulledLog,
          {
            entity: "fasting",
            id: "fasting",
            data: { value: { "2026-03-10": "fasted" } },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
          {
            entity: "dua_favorites",
            id: "dua_favorites",
            data: { order: ["d1"] },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await runSync(user);

    expect(await PrayerRepository.getLog("dhuhr", "2026-07-03")).toBeDefined();
    expect(hasUnsyncedTrackingChanges()).toBe(false);
  });

  it("a pulled vault document does not ask for another sync", async () => {
    mockPull.mockResolvedValue(
      pullResult({
        changes: [
          {
            entity: "vault_debts",
            id: "vault_debts",
            data: { value: { ct: "x" } },
            updatedAt: "2026-07-04T00:00:00.000Z",
          },
        ],
      }),
    );

    await expect(runSync(user)).resolves.toMatchObject({ status: "ok", pulled: 1 });

    expect(hasUnsyncedTrackingChanges()).toBe(false);
  });

  it("an unrelated edit made while pulled records are applied still asks for a push", async () => {
    mockPull.mockResolvedValue(pullResult({ changes: [pulledLog] }));
    const applyRemoteLog = PrayerRepository.applyRemoteLog.bind(PrayerRepository);
    jest.spyOn(PrayerRepository, "applyRemoteLog").mockImplementation(async (log) => {
      // The user marks a fasting day while the Salah log is being applied.
      await writeJSON(DB_KEYS.fasting, { "2026-03-11": "fasted" });
      await applyRemoteLog(log);
    });

    await runSync(user);

    expect(hasUnsyncedTrackingChanges()).toBe(true);
  });
});

// D85: ops can pause cloud sync uploads; pulls continue and nothing local is lost.
describe("runSync — uploads paused by remote config", () => {
  beforeEach(async () => {
    resetRemoteConfig();
    await PrayerRepository.upsertLog({
      id: "p",
      prayerId: "asr",
      date: "2026-07-03",
      status: "completed",
      updatedAt: "2026-07-03T10:00:00.000Z",
      source: "manual",
    });
    await PrayerRepository.remove("asr", "2026-07-03"); // records a tombstone
  });

  afterEach(() => resetRemoteConfig());

  it("pulls without pushing and keeps the watermark, tombstones and dirty preferences", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      privacyCleanup: 1,
      pullVersion: SYNC_PULL_VERSION,
      lastPushedAt: "2026-07-01T00:00:00.000Z",
      lastSyncedAt: "2026-07-02T00:00:00.000Z",
    });
    markPreferencesDirty();
    setRemoteSwitches({ cloud_sync_upload: false });

    const result = await runSync(user);

    expect(result).toEqual(expect.objectContaining({ status: "ok", pushed: 0 }));
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockPull).toHaveBeenCalledTimes(1);
    const meta = await readJSON<{ lastPushedAt?: string }>(DB_KEYS.syncMetadata, {});
    expect(meta.lastPushedAt).toBe("2026-07-01T00:00:00.000Z");
    expect(await TombstoneRepository.getAll()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "asr::2026-07-03" })]),
    );
    expect(hasPendingPreferenceChanges()).toBe(true);
  });

  it("uploads the queued changes once uploads resume", async () => {
    setRemoteSwitches({ cloud_sync_upload: false });
    await runSync(user);
    expect(mockPush).not.toHaveBeenCalled();

    resetRemoteConfig();
    await runSync(user);

    const pushed = mockPush.mock.calls[0]?.[1] as SyncRecordDto[];
    expect(pushed.some((r) => r.deletedAt && r.id === "asr::2026-07-03")).toBe(true);
    expect(await TombstoneRepository.getAll()).toHaveLength(0);
  });
});
