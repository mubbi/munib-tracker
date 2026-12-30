/**
 * Cloud sync against the month-sharded histories (`db/month-shards.ts`) and the
 * per-item removal markers of the union-merged lists (`db/item-tombstones.ts`).
 */
import type {
  SyncPullResponseDto,
  SyncPushResponseDto,
  SyncRecordDto,
} from "@munib-tracker/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { syncPull, syncPush } from "@/api/endpoints";
import type { StoredSession } from "@/auth/session-store";
import { PrayerRepository, QuranRepository, ZikrRepository } from "@/db";
import { DB_KEYS, prayerLogKey, zikrProgressKey } from "@/db/keys";
import { __resetMonthShardsForTests, listMonthShardKeys } from "@/db/month-shards";
import {
  applyRemoteDuaFavorites,
  duaFavoritesStore,
  readDuaFavoritesBlob,
} from "@/stores/dua-favorites-store";

import { __setBlobSyncModuleForTests, runSync } from "./sync-engine";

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

__setBlobSyncModuleForTests(require("./blob-sync") as typeof import("./blob-sync"));

const mockPush = syncPush as jest.MockedFunction<typeof syncPush>;
const mockPull = syncPull as jest.MockedFunction<typeof syncPull>;

const user: StoredSession = {
  accessToken: "access",
  refreshToken: "refresh",
  accountType: "user",
  userId: "u1",
};

function pushResult(): SyncPushResponseDto {
  return { accepted: 0, conflicts: [] };
}
function pullResult(changes: SyncRecordDto[] = []): SyncPullResponseDto {
  return { changes, serverTime: "2026-07-04T00:00:00.000Z" };
}
function pushed(): SyncRecordDto[] {
  return mockPush.mock.calls.flatMap((call) => call[1] as SyncRecordDto[]);
}

const log = (prayerId: string, date: string, updatedAt: string) => ({
  id: `id-${prayerId}-${date}`,
  prayerId,
  date,
  status: "completed",
  updatedAt,
  source: "manual",
});

beforeEach(async () => {
  __resetMonthShardsForTests();
  await AsyncStorage.clear();
  duaFavoritesStore.setState({ order: [], updatedAt: undefined, isReady: false });
  mockPush.mockReset();
  mockPull.mockReset();
  mockPush.mockResolvedValue(pushResult());
  mockPull.mockResolvedValue(pullResult());
});

describe("month-sharded history sync", () => {
  it("pushes a legacy history, then applies pulled logs into their month rows", async () => {
    // An older build's single history row.
    await AsyncStorage.setItem(
      DB_KEYS.prayerLogs,
      JSON.stringify({
        [prayerLogKey("fajr", "2026-05-31")]: log("fajr", "2026-05-31", "2026-05-31T05:00:00.000Z"),
        [prayerLogKey("fajr", "2026-06-01")]: log("fajr", "2026-06-01", "2026-06-01T05:00:00.000Z"),
      }),
    );
    await AsyncStorage.setItem(
      DB_KEYS.zikrProgress,
      JSON.stringify({
        [zikrProgressKey("tasbih", "2026-06-01")]: {
          id: "z1",
          zikrId: "tasbih",
          date: "2026-06-01",
          count: 33,
          target: 33,
          completed: true,
          updatedAt: "2026-06-01T06:00:00.000Z",
        },
      }),
    );
    mockPull.mockResolvedValue(
      pullResult([
        {
          entity: "prayer_logs",
          id: prayerLogKey("isha", "2026-07-02"),
          data: log("isha", "2026-07-02", "2026-07-02T20:00:00.000Z"),
          updatedAt: "2026-07-02T20:00:00.000Z",
        },
        {
          entity: "prayer_logs",
          id: prayerLogKey("fajr", "2026-05-31"),
          data: { prayerId: "fajr", date: "2026-05-31" },
          updatedAt: "2026-07-03T00:00:00.000Z",
          deletedAt: "2026-07-03T00:00:00.000Z",
        },
      ] as SyncRecordDto[]),
    );

    await expect(runSync(user)).resolves.toMatchObject({ status: "ok" });

    const sent = pushed();
    expect(
      sent
        .filter((r) => r.entity === "prayer_logs")
        .map((r) => r.id)
        .sort(),
    ).toEqual([prayerLogKey("fajr", "2026-05-31"), prayerLogKey("fajr", "2026-06-01")]);
    expect(sent.some((r) => r.entity === "zikr_progress")).toBe(true);
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
    expect(await listMonthShardKeys(DB_KEYS.prayerLogs)).toEqual([
      `${DB_KEYS.prayerLogs}/2026-06`,
      `${DB_KEYS.prayerLogs}/2026-07`,
    ]);
    expect(await PrayerRepository.getLog("isha", "2026-07-02")).toMatchObject({
      status: "completed",
    });
    expect(await PrayerRepository.getLog("fajr", "2026-05-31")).toBeUndefined();
    expect(await ZikrRepository.getByDate("2026-06-01")).toHaveLength(1);
  });
});

describe("removal markers through sync", () => {
  it("pushes a dua favorite's removal and keeps it removed against an older remote list", async () => {
    await duaFavoritesStore.getState().setOrder(["a", "b"]);
    await duaFavoritesStore.getState().toggle("a");

    // The server copy (from an older build) still lists "a", with no markers.
    mockPull.mockResolvedValue(
      pullResult([
        {
          entity: "dua_favorites",
          id: "dua_favorites",
          data: { order: ["a", "b"] },
          updatedAt: "2999-01-01T00:00:00.000Z",
        },
      ] as SyncRecordDto[]),
    );

    await runSync(user);

    const record = pushed().find((r) => r.entity === "dua_favorites");
    expect(record?.data).toMatchObject({ order: ["b"], removed: { a: expect.any(String) } });
    expect((await readDuaFavoritesBlob()).order).toEqual(["b"]);
  });

  it("applies another device's dua favorite removal", async () => {
    // Relative to now: markers older than TOMBSTONE_TTL_DAYS are pruned on merge.
    const removedAt = new Date().toISOString();
    await applyRemoteDuaFavorites(["a", "b"], "2026-07-01T00:00:00.000Z");
    mockPull.mockResolvedValue(
      pullResult([
        {
          entity: "dua_favorites",
          id: "dua_favorites",
          data: { order: ["b"], removed: { a: removedAt } },
          updatedAt: removedAt,
        },
      ] as SyncRecordDto[]),
    );

    await runSync(user);

    expect((await readDuaFavoritesBlob()).order).toEqual(["b"]);
  });

  it("sends Qur'an bookmark removal markers as the record's `removed`", async () => {
    await QuranRepository.toggleBookmark(2, 255);
    await QuranRepository.removeBookmark(2, 255);

    await runSync(user);

    const record = pushed().find((r) => r.entity === "quran_bookmarks");
    expect(record?.data).toEqual({ bookmarks: [], removed: { "2:255": expect.any(String) } });
  });
});
