import type { PrayerLog, ZikrProgress } from "@munib-tracker/shared/types";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { resetDatabase } from "./index";
import { DB_KEYS, monthShardBase, monthShardId, monthShardKey, prayerLogKey } from "./keys";
import { runMigrations } from "./migrations";
import {
  __resetMonthShardsForTests,
  ensureMonthShards,
  listMonthShardKeys,
  migrateHistoryToMonthShards,
  readMonthShardedMap,
  replaceMonthShardedMap,
} from "./month-shards";
import { PrayerRepository } from "./repositories/prayer-repository";
import { ZikrRepository } from "./repositories/zikr-repository";
import { CORRUPT_KEY_SUFFIX, writeJSON } from "./store";

const mockGetItem = AsyncStorage.getItem as jest.MockedFunction<typeof AsyncStorage.getItem>;
const mockSetItem = AsyncStorage.setItem as jest.MockedFunction<typeof AsyncStorage.setItem>;
// The in-memory implementations behind the jest.fn wrappers (`jest.setup.ts`).
const realGetItem = mockGetItem.getMockImplementation() as typeof AsyncStorage.getItem;
const realSetItem = mockSetItem.getMockImplementation() as typeof AsyncStorage.setItem;

const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;

function log(prayerId: string, date: string, updatedAt = `${date}T05:00:00.000Z`): PrayerLog {
  return {
    id: `id-${prayerId}-${date}`,
    prayerId: prayerId as PrayerLog["prayerId"],
    date,
    status: "completed",
    updatedAt,
    source: "manual",
  };
}

function isoDay(start: Date, offset: number): string {
  const day = new Date(start.getTime() + offset * 86_400_000);
  return day.toISOString().slice(0, 10);
}

/** Three years of five daily logs (~5,500 entries) as the single legacy row. */
function largeLegacyHistory(): Record<string, PrayerLog> {
  const legacy: Record<string, PrayerLog> = {};
  const start = new Date("2024-01-01T00:00:00.000Z");
  for (let i = 0; i < 3 * 365; i += 1) {
    const date = isoDay(start, i);
    for (const prayerId of PRAYERS) legacy[prayerLogKey(prayerId, date)] = log(prayerId, date);
  }
  return legacy;
}

async function seedLegacy(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

async function rawShard(key: string): Promise<Record<string, unknown> | null> {
  const raw = await AsyncStorage.getItem(key);
  return raw == null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

beforeEach(async () => {
  __resetMonthShardsForTests();
  await AsyncStorage.clear();
});

afterEach(() => {
  mockGetItem.mockImplementation(realGetItem);
  mockSetItem.mockImplementation(realSetItem);
});

describe("month shard keys", () => {
  it("maps a date to its month row and back to the base key", () => {
    expect(monthShardId("2026-12-21")).toBe("2026-12");
    expect(monthShardId("garbage")).toBe("undated");
    expect(monthShardId(undefined)).toBe("undated");
    const key = monthShardKey(DB_KEYS.prayerLogs, "2026-12-21");
    expect(key).toBe(`${DB_KEYS.prayerLogs}/2026-12`);
    expect(monthShardBase(key)).toBe(DB_KEYS.prayerLogs);
    expect(monthShardBase(`${DB_KEYS.prayerLogs}/2026-12${CORRUPT_KEY_SUFFIX}`)).toBeUndefined();
    expect(monthShardBase(`${DB_KEYS.hadithBookCache}/2026-12`)).toBeUndefined();
  });
});

describe("splitting the legacy whole-history row", () => {
  it("moves a large legacy blob into one row per month, then removes it", async () => {
    const legacy = largeLegacyHistory();
    await seedLegacy(DB_KEYS.prayerLogs, legacy);

    await migrateHistoryToMonthShards();

    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
    const shards = await listMonthShardKeys(DB_KEYS.prayerLogs);
    expect(shards).toHaveLength(36);
    expect(shards[0]).toBe(`${DB_KEYS.prayerLogs}/2024-01`);
    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual(legacy);
    // A month row holds only that month.
    const june = await rawShard(`${DB_KEYS.prayerLogs}/2025-06`);
    expect(Object.keys(june ?? {})).toHaveLength(30 * PRAYERS.length);
    expect(
      Object.values(june ?? {}).every((entry) => (entry as PrayerLog).date.startsWith("2025-06")),
    ).toBe(true);
  });

  it("runs from the schema migration and is a no-op once done", async () => {
    await seedLegacy(DB_KEYS.zikrProgress, {
      "subhanallah::2026-01-31": { zikrId: "subhanallah", date: "2026-01-31", count: 3 },
      "subhanallah::2026-02-01": { zikrId: "subhanallah", date: "2026-02-01", count: 5 },
    });
    await writeJSON(DB_KEYS.version, 2);

    await runMigrations();
    await runMigrations();

    expect(await AsyncStorage.getItem(DB_KEYS.zikrProgress)).toBeNull();
    expect(await listMonthShardKeys(DB_KEYS.zikrProgress)).toEqual([
      `${DB_KEYS.zikrProgress}/2026-01`,
      `${DB_KEYS.zikrProgress}/2026-02`,
    ]);
  });

  it("resumes a split that stopped part-way, losing and duplicating nothing", async () => {
    const legacy = {
      [prayerLogKey("fajr", "2026-01-10")]: log("fajr", "2026-01-10"),
      [prayerLogKey("fajr", "2026-02-10")]: log("fajr", "2026-02-10"),
      [prayerLogKey("fajr", "2026-03-10")]: log("fajr", "2026-03-10"),
    };
    await seedLegacy(DB_KEYS.prayerLogs, legacy);
    // The first run dies writing the second month.
    let writes = 0;
    mockSetItem.mockImplementation(async (key, value) => {
      if (key.startsWith(`${DB_KEYS.prayerLogs}/`) && ++writes === 2) {
        throw new Error("disk full");
      }
      return realSetItem(key, value);
    });

    await expect(ensureMonthShards(DB_KEYS.prayerLogs)).resolves.toBeUndefined();

    // The legacy row is still the source of truth; one month already moved.
    expect(JSON.parse((await AsyncStorage.getItem(DB_KEYS.prayerLogs)) ?? "{}")).toEqual(legacy);
    expect(await listMonthShardKeys(DB_KEYS.prayerLogs)).toEqual([`${DB_KEYS.prayerLogs}/2026-01`]);

    // Next launch: the split runs again and completes.
    mockSetItem.mockImplementation(realSetItem);
    __resetMonthShardsForTests();
    await expect(PrayerRepository.getAll()).resolves.toHaveLength(3);
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual(legacy);
  });

  it("keeps a newer entry already in a month row over the legacy copy", async () => {
    const key = prayerLogKey("fajr", "2026-01-10");
    const newer = { ...log("fajr", "2026-01-10", "2026-01-11T00:00:00.000Z"), status: "missed" };
    await seedLegacy(`${DB_KEYS.prayerLogs}/2026-01`, { [key]: newer });
    await seedLegacy(DB_KEYS.prayerLogs, { [key]: log("fajr", "2026-01-10") });

    await migrateHistoryToMonthShards();

    expect(await PrayerRepository.getLog("fajr", "2026-01-10")).toEqual(newer);
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
  });

  it("leaves the legacy row in place when it can't be read, and retries next launch", async () => {
    const legacy = { [prayerLogKey("fajr", "2026-01-10")]: log("fajr", "2026-01-10") };
    await seedLegacy(DB_KEYS.prayerLogs, legacy);
    mockGetItem.mockImplementation(async (key) => {
      if (key === DB_KEYS.prayerLogs) throw new Error("I/O error");
      return realGetItem(key);
    });

    // The app keeps working on the month rows meanwhile.
    await PrayerRepository.setStatus("dhuhr", "2026-01-11", "completed");
    expect(await PrayerRepository.getByDate("2026-01-11")).toHaveLength(1);

    mockGetItem.mockImplementation(realGetItem);
    __resetMonthShardsForTests();
    const all = await PrayerRepository.getAll();
    expect(all.map((entry) => entry.prayerId).sort()).toEqual(["dhuhr", "fajr"]);
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
  });

  it("splits a legacy row lazily on first access (e.g. seeded by an older build)", async () => {
    await seedLegacy(DB_KEYS.prayerLogs, {
      [prayerLogKey("isha", "2026-05-31")]: log("isha", "2026-05-31"),
    });
    expect(await PrayerRepository.getLog("isha", "2026-05-31")).toMatchObject({
      status: "completed",
    });
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
  });

  it("files entries without a valid date under `undated`", async () => {
    await seedLegacy(DB_KEYS.prayerLogs, { odd: { status: "completed" } });
    await migrateHistoryToMonthShards();
    expect(await rawShard(`${DB_KEYS.prayerLogs}/undated`)).toEqual({
      odd: { status: "completed" },
    });
  });

  it("moves a legacy row that isn't a record aside instead of splitting it", async () => {
    await seedLegacy(DB_KEYS.prayerLogs, ["not", "a", "map"]);
    await migrateHistoryToMonthShards();
    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
    expect(await AsyncStorage.getItem(`${DB_KEYS.prayerLogs}${CORRUPT_KEY_SUFFIX}`)).toBe(
      JSON.stringify(["not", "a", "map"]),
    );
  });
});

describe("month-sharded repositories", () => {
  it("writes across a month boundary into two rows and reads ranges across them", async () => {
    await PrayerRepository.setStatus("isha", "2026-01-31", "completed");
    await PrayerRepository.setStatus("fajr", "2026-02-01", "completed");
    await ZikrRepository.increment("subhanallah", "2026-01-31", 33);
    await ZikrRepository.increment("subhanallah", "2026-02-01", 33, 2);

    expect(Object.keys((await rawShard(`${DB_KEYS.prayerLogs}/2026-01`)) ?? {})).toEqual([
      prayerLogKey("isha", "2026-01-31"),
    ]);
    expect(Object.keys((await rawShard(`${DB_KEYS.prayerLogs}/2026-02`)) ?? {})).toEqual([
      prayerLogKey("fajr", "2026-02-01"),
    ]);
    expect(
      (await PrayerRepository.getRange("2026-01-31", "2026-02-01")).map((l) => l.date),
    ).toEqual(["2026-01-31", "2026-02-01"]);
    expect(await PrayerRepository.getRange("2026-02-01", "2026-02-28")).toHaveLength(1);
    expect(await PrayerRepository.getByDate("2026-01-31")).toHaveLength(1);
    const zikr = await ZikrRepository.getRange("2026-01-01", "2026-02-28");
    expect(zikr.map((entry: ZikrProgress) => [entry.date, entry.count])).toEqual([
      ["2026-01-31", 1],
      ["2026-02-01", 2],
    ]);
  });

  it("reads only the month a single-day lookup needs", async () => {
    await PrayerRepository.setStatus("fajr", "2026-01-10", "completed");
    await PrayerRepository.setStatus("fajr", "2026-02-10", "completed");
    mockGetItem.mockClear();

    await PrayerRepository.getByDate("2026-02-10");

    const read = mockGetItem.mock.calls.map(([key]) => key);
    expect(read).toContain(`${DB_KEYS.prayerLogs}/2026-02`);
    expect(read).not.toContain(`${DB_KEYS.prayerLogs}/2026-01`);
  });

  it("drops a month row once its last entry is removed", async () => {
    await PrayerRepository.setStatus("fajr", "2026-03-01", "completed");
    await PrayerRepository.remove("fajr", "2026-03-01", { tombstone: false });
    expect(await AsyncStorage.getItem(`${DB_KEYS.prayerLogs}/2026-03`)).toBeNull();
  });

  it("applies excused reasons only to the months of the given days", async () => {
    await PrayerRepository.setFlags("fajr", "2026-04-02", { isExcused: true });
    await PrayerRepository.setFlags("fajr", "2026-05-02", { isExcused: true });
    await expect(PrayerRepository.setExcusedReasonsLocal({ "2026-05-02": "hayd" })).resolves.toBe(
      1,
    );
    expect(await PrayerRepository.getLog("fajr", "2026-05-02")).toMatchObject({
      excusedReason: "hayd",
    });
    expect(await PrayerRepository.getLog("fajr", "2026-04-02")).not.toHaveProperty("excusedReason");
  });

  it("reset removes every month row and any legacy row", async () => {
    await PrayerRepository.setStatus("fajr", "2026-01-10", "completed");
    await ZikrRepository.increment("subhanallah", "2026-02-10", 33);
    await AsyncStorage.setItem(DB_KEYS.prayerLogs, "{}");

    await resetDatabase();

    const keys = await AsyncStorage.getAllKeys();
    expect(keys.filter((key) => key.startsWith(DB_KEYS.prayerLogs))).toEqual([]);
    expect(keys.filter((key) => key.startsWith(DB_KEYS.zikrProgress))).toEqual([]);
  });

  it("replaceMonthShardedMap restores a whole-history record into month rows", async () => {
    await PrayerRepository.setStatus("fajr", "2025-12-01", "completed");
    const restored = {
      [prayerLogKey("asr", "2026-06-15")]: log("asr", "2026-06-15"),
      [prayerLogKey("asr", "2026-07-15")]: log("asr", "2026-07-15"),
    };

    await replaceMonthShardedMap(DB_KEYS.prayerLogs, restored);

    expect(await listMonthShardKeys(DB_KEYS.prayerLogs)).toEqual([
      `${DB_KEYS.prayerLogs}/2026-06`,
      `${DB_KEYS.prayerLogs}/2026-07`,
    ]);
    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual(restored);
  });
});
