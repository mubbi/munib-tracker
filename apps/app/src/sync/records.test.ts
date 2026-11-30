import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { PrayerLog, UserPreferences } from "@munib-tracker/shared/types";

import { buildSyncRecords } from "./records";

const prefs: UserPreferences = {
  ...DEFAULT_USER_PREFERENCES,
  favoriteZikrIds: ["z1"],
  favoriteZikrOrder: ["z1"],
  updatedAt: "2026-07-03T11:00:00.000Z",
  favoritesUpdatedAt: "2026-07-03T11:00:00.000Z",
};

const log: PrayerLog = {
  id: "p1",
  prayerId: "fajr",
  date: "2026-07-03",
  status: "completed",
  updatedAt: "2026-07-03T05:00:00.000Z",
  source: "manual",
};

/** Empty defaults for the blob entities so each test can focus on what it seeds. */
const blobFields = {
  duaFavorites: { order: [] as string[] },
  duroodFavorites: { order: [] as string[] },
  nameFavorites: { order: [] as string[] },
  quranBookmarks: [] as [],
  quranLastRead: null,
  hadithBookmarks: [] as [],
  customTasbeeh: { items: [] as [] },
} as const;

describe("buildSyncRecords", () => {
  const records = buildSyncRecords({
    nowIso: "2026-07-03T12:00:00.000Z",
    prayerLogs: [log],
    zikrProgress: [
      { id: "z", zikrId: "morning-1", date: "2026-07-03", count: 33, target: 33, completed: true },
    ],
    qazaCounters: [{ prayerId: "fajr", remaining: 4, completed: 1 }],
    roza: { remaining: 2, completed: 0 },
    preferences: prefs,
    tombstones: [],
    ...blobFields,
  });

  it("emits one record per entity type that was touched", () => {
    const entities = new Set(records.map((r) => r.entity));
    expect(entities).toEqual(
      new Set(["prayer_logs", "zikr_progress", "qaza_entries", "preferences", "favorites"]),
    );
  });

  it("uses the prayer log's own updatedAt", () => {
    const prayer = records.find((r) => r.entity === "prayer_logs");
    expect(prayer?.updatedAt).toBe("2026-07-03T05:00:00.000Z");
  });

  it("includes a roza record under qaza_entries", () => {
    const roza = records.find((r) => r.entity === "qaza_entries" && r.id === "roza");
    expect(roza?.data.remaining).toBe(2);
  });

  it("captures favorites order", () => {
    const fav = records.find((r) => r.entity === "favorites");
    expect(fav?.data.order).toEqual(["z1"]);
  });

  it("uses the record's own updatedAt when available", () => {
    const zikr = records.find((r) => r.entity === "zikr_progress");
    // The seeded zikr entry has no updatedAt, so it falls back to nowIso.
    expect(zikr?.updatedAt).toBe("2026-07-03T12:00:00.000Z");
  });

  it("emits deletions as records with deletedAt so they propagate", () => {
    const withTombstone = buildSyncRecords({
      nowIso: "2026-07-03T12:00:00.000Z",
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      preferences: prefs,
      tombstones: [
        { entity: "prayer_logs", id: "fajr::2026-07-01", deletedAt: "2026-07-03T09:00:00.000Z" },
      ],
      ...blobFields,
    });
    const deletion = withTombstone.find((r) => r.deletedAt);
    expect(deletion?.entity).toBe("prayer_logs");
    expect(deletion?.id).toBe("fajr::2026-07-01");
    expect(deletion?.deletedAt).toBe("2026-07-03T09:00:00.000Z");
    // The payload carries enough to apply the delete on the other device.
    expect(deletion?.data).toMatchObject({ prayerId: "fajr", date: "2026-07-01" });
  });

  it("omits untouched zero qaza/roza and default preferences", () => {
    const pristine = buildSyncRecords({
      nowIso: "2026-07-03T12:00:00.000Z",
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: [
        { prayerId: "fajr", remaining: 0, completed: 0 },
        { prayerId: "dhuhr", remaining: 0, completed: 0 },
      ],
      roza: { remaining: 0, completed: 0 },
      preferences: { ...DEFAULT_USER_PREFERENCES },
      tombstones: [],
      ...blobFields,
    });
    expect(pristine.map((r) => r.entity)).toEqual([]);
  });

  it("emits zeroed qaza when updatedAt is set (user reset)", () => {
    const reset = buildSyncRecords({
      nowIso: "2026-07-03T12:00:00.000Z",
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: [
        { prayerId: "fajr", remaining: 0, completed: 0, updatedAt: "2026-07-03T10:00:00.000Z" },
      ],
      roza: { remaining: 0, completed: 0, updatedAt: "2026-07-03T10:00:00.000Z" },
      preferences: { ...DEFAULT_USER_PREFERENCES },
      tombstones: [],
      ...blobFields,
    });
    expect(reset.filter((r) => r.entity === "qaza_entries")).toHaveLength(2);
  });
});

describe("buildSyncRecords blob fallbacks", () => {
  const NOW = "2026-07-03T12:00:00.000Z";
  function setup(overrides: Partial<Parameters<typeof buildSyncRecords>[0]> = {}) {
    return buildSyncRecords({
      nowIso: NOW,
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      preferences: prefs,
      tombstones: [],
      ...blobFields,
      ...overrides,
    });
  }

  it("sends an empty payload for tombstones of non-prayer entities", () => {
    const records = setup({
      tombstones: [{ entity: "zikr_progress", id: "z::d", deletedAt: NOW }],
    });
    expect(records.find((r) => r.deletedAt)?.data).toEqual({});
  });

  it("stamps a last-read position without its own time with the sync time", () => {
    const records = setup({ quranLastRead: { surah: 2, ayah: 255 } });
    expect(records.find((r) => r.entity === "quran_last_read")?.updatedAt).toBe(NOW);
  });

  it("stamps bookmarks without a watermark with the sync time", () => {
    const records = setup({
      quranBookmarks: [{ id: "b", surah: 1, ayah: 1, createdAt: NOW }],
    });
    expect(records.find((r) => r.entity === "quran_bookmarks")?.updatedAt).toBe(NOW);
  });
});

describe("buildSyncRecords — per-salah adhkar", () => {
  it("keeps each salah's count of the same zikr as its own record", () => {
    const records = buildSyncRecords({
      nowIso: "2026-11-21T12:00:00.000Z",
      prayerLogs: [],
      zikrProgress: [
        {
          id: "a",
          zikrId: "after_prayer-tasbih",
          date: "2026-11-21",
          count: 33,
          target: 33,
          completed: true,
          prayerId: "fajr",
          updatedAt: "2026-11-21T05:40:00.000Z",
        },
        {
          id: "b",
          zikrId: "after_prayer-tasbih",
          date: "2026-11-21",
          count: 12,
          target: 33,
          completed: false,
          prayerId: "dhuhr",
          updatedAt: "2026-11-21T12:31:00.000Z",
        },
      ],
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      preferences: { ...prefs, updatedAt: undefined },
      tombstones: [],
      ...blobFields,
    }).filter((r) => r.entity === "zikr_progress");

    expect(records.map((r) => r.id)).toEqual([
      "after_prayer-tasbih::2026-11-21::fajr",
      "after_prayer-tasbih::2026-11-21::dhuhr",
    ]);
    expect(records.map((r) => (r.data as { prayerId?: string }).prayerId)).toEqual([
      "fajr",
      "dhuhr",
    ]);
    expect(records[1].updatedAt).toBe("2026-11-21T12:31:00.000Z");
  });
});

describe("buildSyncRecords — blob entities", () => {
  const NOW = "2026-07-03T12:00:00.000Z";
  const EDITED = "2026-07-02T09:00:00.000Z";
  const untouchedPrefs: UserPreferences = {
    ...DEFAULT_USER_PREFERENCES,
    favoriteZikrIds: [],
    favoriteZikrOrder: [],
    updatedAt: undefined,
    favoritesUpdatedAt: undefined,
  };

  function setup(overrides: Partial<Parameters<typeof buildSyncRecords>[0]> = {}) {
    return buildSyncRecords({
      nowIso: NOW,
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      preferences: untouchedPrefs,
      tombstones: [],
      ...blobFields,
      ...overrides,
    });
  }

  function record(records: ReturnType<typeof buildSyncRecords>, entity: string) {
    return records.find((r) => r.entity === entity);
  }

  it("emits nothing for a fresh install", () => {
    expect(setup()).toEqual([]);
  });

  it("stamps zikr favorites without a watermark with the sync time", () => {
    const records = setup({
      preferences: { ...untouchedPrefs, favoriteZikrIds: [], favoriteZikrOrder: ["z9"] },
    });
    expect(record(records, "favorites")).toEqual({
      entity: "favorites",
      id: "favorites",
      data: { ids: [], order: ["z9"] },
      updatedAt: NOW,
    });
    expect(record(records, "preferences")).toBeUndefined();
  });

  it("emits an emptied zikr favorites list once it has a watermark", () => {
    const records = setup({ preferences: { ...untouchedPrefs, favoritesUpdatedAt: EDITED } });
    expect(record(records, "favorites")?.updatedAt).toBe(EDITED);
  });

  it.each([
    ["dua_favorites", "duaFavorites"],
    ["durood_favorites", "duroodFavorites"],
    ["name_favorites", "nameFavorites"],
  ] as const)("%s: emits with its own time, or the sync time when unstamped", (entity, field) => {
    const stamped = setup({ [field]: { order: [], updatedAt: EDITED } });
    expect(record(stamped, entity)).toEqual({
      entity,
      id: entity,
      data: { order: [] },
      updatedAt: EDITED,
    });

    const unstamped = setup({ [field]: { order: ["a", "b"] } });
    expect(record(unstamped, entity)).toEqual({
      entity,
      id: entity,
      data: { order: ["a", "b"] },
      updatedAt: NOW,
    });
  });

  it("emits emptied Qur'an bookmarks under their watermark", () => {
    const records = setup({ quranBookmarksUpdatedAt: EDITED });
    expect(record(records, "quran_bookmarks")).toMatchObject({
      data: { bookmarks: [] },
      updatedAt: EDITED,
    });
  });

  it("uses the last-read position's own time when present", () => {
    const records = setup({ quranLastRead: { surah: 2, ayah: 255, updatedAt: EDITED } });
    expect(record(records, "quran_last_read")?.updatedAt).toBe(EDITED);
  });

  it("hadith bookmarks: watermark when set, sync time otherwise", () => {
    const bookmark = {
      id: "h1",
      hadithId: "bukhari:1",
      collection: "bukhari",
      number: "1",
      createdAt: EDITED,
    };
    expect(record(setup({ hadithBookmarksUpdatedAt: EDITED }), "hadith_bookmarks")).toEqual({
      entity: "hadith_bookmarks",
      id: "hadith_bookmarks",
      data: { bookmarks: [] },
      updatedAt: EDITED,
    });
    expect(record(setup({ hadithBookmarks: [bookmark] }), "hadith_bookmarks")).toEqual({
      entity: "hadith_bookmarks",
      id: "hadith_bookmarks",
      data: { bookmarks: [bookmark] },
      updatedAt: NOW,
    });
  });

  it("custom tasbeeh: watermark when set, sync time otherwise", () => {
    const item = {
      id: "t1",
      title: "Mine",
      description: "",
      target: 0,
      count: 4,
      createdAt: EDITED,
      updatedAt: EDITED,
    };
    expect(
      record(setup({ customTasbeeh: { items: [], updatedAt: EDITED } }), "custom_tasbeeh"),
    ).toEqual({
      entity: "custom_tasbeeh",
      id: "custom_tasbeeh",
      data: { items: [] },
      updatedAt: EDITED,
    });
    expect(record(setup({ customTasbeeh: { items: [item] } }), "custom_tasbeeh")).toEqual({
      entity: "custom_tasbeeh",
      id: "custom_tasbeeh",
      data: { items: [item] },
      updatedAt: NOW,
    });
  });
});
