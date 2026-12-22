import AsyncStorage from "@react-native-async-storage/async-storage";

import { BACKUP_KEYS, DB_KEYS, RESET_KEYS } from "@/db/keys";
import { readMonthShardedMap } from "@/db/month-shards";
import { readJSON, writeJSON } from "@/db/store";
import {
  applyBackup,
  exportBackup,
  invalidateSyncStateAfterRestore,
  parseBackup,
} from "@/lib/backup";

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe("backup export/import", () => {
  it("round-trips user data through export → parse → apply", async () => {
    await writeJSON(DB_KEYS.prayerLogs, { a: 1 });
    await writeJSON(DB_KEYS.customTasbeeh, { t1: { title: "x" } });
    // Keys added to the corpus after the first release must round-trip too.
    await writeJSON(DB_KEYS.hifz, { "2:255": "memorized" });
    await writeJSON(DB_KEYS.learnDuaProgress, ["dua-1"]);
    // A cache key must NOT be included in the backup.
    await writeJSON(DB_KEYS.weatherCache, { temp: 20 });

    const text = await exportBackup("2026-07-06T00:00:00.000Z");
    const parsed = JSON.parse(text);
    expect(parsed.app).toBe("munib-tracker");
    expect(parsed.data[DB_KEYS.prayerLogs]).toEqual({ a: 1 });
    expect(parsed.data[DB_KEYS.weatherCache]).toBeUndefined();

    await AsyncStorage.clear();
    const result = parseBackup(text);
    expect(result.ok).toBe(true);
    if (result.ok) await applyBackup(result.file);

    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual({ a: 1 });
    expect(await readJSON(DB_KEYS.customTasbeeh, null)).toEqual({ t1: { title: "x" } });
    expect(await readJSON(DB_KEYS.hifz, null)).toEqual({ "2:255": "memorized" });
    expect(await readJSON(DB_KEYS.learnDuaProgress, null)).toEqual(["dua-1"]);
  });

  it("replaces local user data wholesale — keys missing from the file are cleared", async () => {
    await writeJSON(DB_KEYS.prayerLogs, { keep: true });
    await writeJSON(DB_KEYS.hifz, { "1:1": "memorized" });
    await writeJSON(DB_KEYS.khushuJournal, { "2026-01-01": { rating: 5 } });

    const text = await exportBackup();
    const result = parseBackup(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Simulate an older/partial backup that never had journal or hifz entries.
    delete result.file.data[DB_KEYS.hifz];
    delete result.file.data[DB_KEYS.khushuJournal];
    // Local device still has those keys from before restore.
    await writeJSON(DB_KEYS.hifz, { "1:1": "stale" });
    await writeJSON(DB_KEYS.khushuJournal, { stale: true });

    await applyBackup(result.file);

    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual({ keep: true });
    expect(await readJSON(DB_KEYS.hifz, null)).toBeNull();
    expect(await readJSON(DB_KEYS.khushuJournal, null)).toBeNull();
  });

  it("clears device-local sync cursors after a restore so restored data re-syncs", async () => {
    await writeJSON(DB_KEYS.syncMetadata, { lastPushedAt: "2026-07-01T00:00:00.000Z" });
    await writeJSON(DB_KEYS.blobSyncState, { fasting: { hash: "abc", updatedAt: "x" } });
    // A user-data key must survive — only the sync bookkeeping is invalidated.
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted" });

    await invalidateSyncStateAfterRestore();

    expect(await readJSON(DB_KEYS.syncMetadata, null)).toBeNull();
    expect(await readJSON(DB_KEYS.blobSyncState, null)).toBeNull();
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({ "2026-03-01": "fasted" });
  });

  it("rejects malformed and foreign files", () => {
    expect(parseBackup("{not json").ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "other", data: {} })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "munib-tracker", version: 99, data: {} })).ok).toBe(
      false,
    );
  });
});

describe("key coverage", () => {
  const CACHE_KEYS = [
    DB_KEYS.quranEditionCache,
    DB_KEYS.quranStudyCache,
    DB_KEYS.hadithBookCache,
    DB_KEYS.audioDurationCache,
    DB_KEYS.reverseGeocodeCache,
    DB_KEYS.weatherCache,
  ];

  it("resets every persisted key except the schema-version marker", () => {
    const everythingButVersion = Object.values(DB_KEYS).filter((key) => key !== DB_KEYS.version);
    expect(new Set(RESET_KEYS)).toEqual(new Set(everythingButVersion));
    expect(RESET_KEYS).not.toContain(DB_KEYS.version);
  });

  it("backs up all user data but never caches or device-local bookkeeping", () => {
    // Backup is a strict subset of what a reset would clear.
    expect(RESET_KEYS).toEqual(expect.arrayContaining(BACKUP_KEYS));
    for (const cache of CACHE_KEYS) expect(BACKUP_KEYS).not.toContain(cache);
    for (const local of [
      DB_KEYS.syncMetadata,
      DB_KEYS.tombstones,
      DB_KEYS.contentReportQueue,
      DB_KEYS.blobSyncState,
      DB_KEYS.zakatCurrency,
    ]) {
      expect(BACKUP_KEYS).not.toContain(local);
    }
    // Personal stores that were historically missed must now be captured.
    for (const key of [
      DB_KEYS.customTasbeeh,
      DB_KEYS.khatm,
      DB_KEYS.hifz,
      DB_KEYS.customAdhkar,
      DB_KEYS.zikrLists,
      DB_KEYS.khushuJournal,
      DB_KEYS.hajjChecklist,
      DB_KEYS.umrahChecklist,
      DB_KEYS.fridayChecklist,
      DB_KEYS.whiteDaysChecklist,
      DB_KEYS.jannahIntentions,
      DB_KEYS.jahannamIntentions,
      DB_KEYS.learnDuaProgress,
      DB_KEYS.qazaRoza,
      DB_KEYS.qazaSchedule,
      DB_KEYS.quranReadingProgress,
      DB_KEYS.zakatCalculator,
      DB_KEYS.fidyahCalculator,
      DB_KEYS.sadaqahGoals,
      DB_KEYS.readingTextVisibility,
      DB_KEYS.toursSeen,
    ]) {
      expect(BACKUP_KEYS).toContain(key);
    }
  });
});

describe("month-sharded histories in backups", () => {
  const LOGS = {
    "fajr::2026-01-31": { id: "a", prayerId: "fajr", date: "2026-01-31", status: "completed" },
    "fajr::2026-02-01": { id: "b", prayerId: "fajr", date: "2026-02-01", status: "completed" },
  };

  it("restores a backup made before the split (one whole record) into month rows", async () => {
    // A row a later month already had locally must not survive the restore.
    await writeJSON(`${DB_KEYS.prayerLogs}/2025-12`, { stale: { date: "2025-12-01" } });
    const oldFormat = JSON.stringify({
      app: "munib-tracker",
      version: 1,
      exportedAt: "2025-06-01T00:00:00.000Z",
      data: { [DB_KEYS.prayerLogs]: LOGS },
    });
    const result = parseBackup(oldFormat);
    if (!result.ok) throw new Error("expected a valid backup");

    await applyBackup(result.file);

    expect(await AsyncStorage.getItem(DB_KEYS.prayerLogs)).toBeNull();
    expect(await readJSON(`${DB_KEYS.prayerLogs}/2026-01`, null)).toEqual({
      "fajr::2026-01-31": LOGS["fajr::2026-01-31"],
    });
    expect(await readJSON(`${DB_KEYS.prayerLogs}/2026-02`, null)).toEqual({
      "fajr::2026-02-01": LOGS["fajr::2026-02-01"],
    });
    expect(await readJSON(`${DB_KEYS.prayerLogs}/2025-12`, null)).toBeNull();
    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual(LOGS);
  });

  it("exports the month rows as one whole record, the format every build reads", async () => {
    await writeJSON(`${DB_KEYS.prayerLogs}/2026-01`, {
      "fajr::2026-01-31": LOGS["fajr::2026-01-31"],
    });
    await writeJSON(`${DB_KEYS.prayerLogs}/2026-02`, {
      "fajr::2026-02-01": LOGS["fajr::2026-02-01"],
    });

    const parsed = JSON.parse(await exportBackup("2026-07-06T00:00:00.000Z"));

    expect(parsed.data[DB_KEYS.prayerLogs]).toEqual(LOGS);
    expect(Object.keys(parsed.data).some((key) => key.startsWith(`${DB_KEYS.prayerLogs}/`))).toBe(
      false,
    );
  });
});
