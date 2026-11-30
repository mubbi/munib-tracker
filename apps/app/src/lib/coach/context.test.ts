import { OBLIGATORY_PRAYERS } from "@munib-tracker/shared/constants";
import type { PrayerLog, PrayerStatus, ZikrItem, ZikrProgress } from "@munib-tracker/shared/types";
import { addDays, buildCoachWeekReport, emptyCoachHistory } from "@munib-tracker/shared/utils";

import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { EMPTY_HABIT_CONTEXT, EMPTY_SUNNAH_HABITS, habitCheckKey } from "@/lib/sunnah-habits";
import { __setZikrItemsForTests } from "@/lib/zikr";

import { makePrayerLog as log } from "../../../../../packages/shared/src/test-support/factories";
import { buildCoachContext, type CoachSources } from "./context";

const WEEK = "2026-11-13"; // Fri → Thu, reviewed Friday 2026-11-20
const TODAY = "2026-11-20";

function day(date: string, status: PrayerStatus, extra: Partial<PrayerLog> = {}): PrayerLog[] {
  return OBLIGATORY_PRAYERS.map((prayer) => log(date, prayer, status, extra));
}

function weekOf(start: string, status: PrayerStatus, extra: Partial<PrayerLog> = {}): PrayerLog[] {
  return Array.from({ length: 7 }, (_, i) => day(addDays(start, i), status, extra)).flat();
}

function sources(overrides: Partial<CoachSources> = {}): CoachSources {
  return {
    today: TODAY,
    weekStart: WEEK,
    prayerLogs: [],
    zikrProgress: [],
    qazaCounters: [],
    qazaDailyProgress: {},
    khatm: { plan: null, read: 0 },
    khushu: [],
    quranReadingProgress: {},
    practiceSessionEnds: [],
    habits: EMPTY_SUNNAH_HABITS,
    habitContext: EMPTY_HABIT_CONTEXT,
    voluntaryFasting: {},
    prefs: { activeExcusedReason: null, homeMasjid: null, bedtime: "22:30" },
    muhasabah: null,
    family: null,
    ...overrides,
  };
}

describe("buildCoachContext (NF-3.14)", () => {
  it("maps the statistics engine into week stats (on time, delayed, jama, weekdays)", () => {
    const logs = [
      ...weekOf(WEEK, "completed").filter(
        (l) =>
          !(l.date === "2026-11-19" && l.prayerId === "asr") &&
          !(l.date === "2026-11-13" && l.prayerId === "isha"),
      ),
      // Thursday's Asr delayed, Friday's Isha in congregation.
      log("2026-11-19", "asr", "delayed"),
      log("2026-11-13", "isha", "completed", { isJama: true }),
    ];
    const ctx = buildCoachContext(sources({ prayerLogs: logs }));
    expect(ctx.week.countedDays).toBe(7);
    expect(ctx.week.perfectDays).toBe(6);
    expect(ctx.week.fard.asr).toEqual({ onTime: 6, delayed: 1, jama: 0, days: 7 });
    expect(ctx.week.fard.isha.jama).toBe(1);
    // 2026-11-19 is a Thursday (index 4): 4 of 5 on time.
    expect(ctx.week.weekdayLevels[4]).toBeCloseTo(0.8);
    expect(ctx.week.activeDays).toBe(7);
    expect(ctx.previousWeeks).toHaveLength(4);
    expect(ctx.previousWeeks[0]?.activeDays).toBe(0);
    expect(ctx.streak).toEqual({ current: 7, best: 7, bestBeforeWeek: 0 });
  });

  it("counts excused days and the dominant reason (travel), leaving them out of rates", () => {
    const logs = [
      ...weekOf(WEEK, "completed").filter((l) => l.date < "2026-11-15"),
      ...Array.from({ length: 5 }, (_, i) =>
        day(addDays("2026-11-15", i), "pending", { isExcused: true, excusedReason: "travel" }),
      ).flat(),
    ];
    const ctx = buildCoachContext(sources({ prayerLogs: logs }));
    expect(ctx.week.excusedDays).toBe(5);
    expect(ctx.week.countedDays).toBe(2);
    expect(ctx.excused).toEqual({ active: null, dominant: "travel" });
    const report = buildCoachWeekReport(ctx, emptyCoachHistory());
    expect(report.mode).toBe("excused");
    expect(report.insights.map((i) => i.variant)).toEqual(["travel"]);
  });

  it("reads Qur'an days from reading progress and practice, fasts, qaza and khatm pace", () => {
    const ctx = buildCoachContext(
      sources({
        quranReadingProgress: {
          1: { updatedAt: new Date(2026, 10, 14, 9).toISOString() },
          2: { updatedAt: new Date(2026, 9, 1, 9).toISOString() },
        },
        practiceSessionEnds: [new Date(2026, 10, 16, 20).toISOString()],
        voluntaryFasting: {
          "2026-11-16": { status: "fasted", updatedAt: "x" },
          "2026-11-17": { status: "fasted", asQaza: true, updatedAt: "x" },
          "2026-11-19": { status: "fasted", deleted: true, updatedAt: "x" },
        },
        qazaCounters: [{ remaining: 30 }, { remaining: 10 }],
        qazaDailyProgress: { "2026-11-14": { date: "2026-11-14", completed: { fajr: 2 } } },
        // 30-day plan started 10 days ago, nothing read: 10 days behind.
        khatm: { plan: { days: 30, startDate: "2026-11-10", unit: "ayah" }, read: 0 },
      } as Partial<CoachSources>),
    );
    expect(ctx.week.quranDays).toBe(2);
    expect(ctx.voluntaryFastsKept).toBe(1);
    expect(ctx.qaza).toMatchObject({ remaining: 40, madeUpThisWeek: 2 });
    expect(ctx.khatm).toEqual({ hasPlan: true, daysBehind: 10 });
    expect(ctx.week.activeDays).toBe(2);
  });

  it("D40: counts every logged reading day and uses the surah stamps only before the log began", () => {
    const at = (d: number) => new Date(2026, 10, d, 9).toISOString();
    const ctx = buildCoachContext(
      sources({
        quranReadingLog: {
          "2026-11-16": { seconds: 300, ayahs: 20, pages: 0 },
          "2026-11-17": { seconds: 0, ayahs: 0, pages: 2 },
          "2026-11-18": { seconds: 120, ayahs: 0, pages: 0 },
          // Previous week — only counted for that week.
          "2026-11-10": { seconds: 60, ayahs: 5, pages: 0 },
        },
        quranReadingProgress: {
          // Before the log's first entry (2026-11-10): the approximation still counts.
          1: { updatedAt: at(8) },
          // On/after the log start: ignored (the log is the source of truth).
          2: { updatedAt: at(14) },
        },
      }),
    );
    expect(ctx.week.quranDays).toBe(3);
    expect(ctx.previousWeeks[0]?.quranDays).toBe(2);
  });

  it("falls back to the surah-progress approximation when the log is empty", () => {
    const ctx = buildCoachContext(
      sources({
        quranReadingLog: {},
        quranReadingProgress: { 1: { updatedAt: new Date(2026, 10, 14, 9).toISOString() } },
      }),
    );
    expect(ctx.week.quranDays).toBe(1);
  });

  it("passes vault counts through and keeps null (locked) as null", () => {
    const locked = buildCoachContext(sources());
    expect(locked.muhasabah).toBeNull();
    expect(locked.family).toBeNull();
    const open = buildCoachContext(
      sources({
        muhasabah: { weekStart: WEEK, reviewDays: 5, perPrompt: {}, istighfarDays: 1 },
        family: {
          tracked: 3,
          dueCount: 1,
          parentDue: true,
          contactsThisWeek: 2,
          asOf: "2026-11-19",
        },
      }),
    );
    expect(open.muhasabah).toEqual({ reviewDays: 5, istighfarDays: 1 });
    expect(open.family).toEqual({ parentDue: true, dueCount: 1, contactsThisWeek: 2 });
  });

  it("averages khushu per fard over four weeks", () => {
    const entry = (date: string, rating: number) => ({
      id: date,
      date,
      prayerId: "fajr" as const,
      rating,
      createdAt: "x",
      updatedAt: "x",
    });
    const ctx = buildCoachContext(
      sources({
        khushu: [entry("2026-11-18", 2), entry("2026-11-01", 1), entry("2026-09-01", 5)],
      }),
    );
    expect(ctx.khushu.fajr).toEqual({ average: 1.5, entries: 2 });
  });

  it("counts focus-lock emergency unlocks inside the reviewed week only (neutral count)", () => {
    const at = (date: string, time: string) => new Date(`${date}T${time}`).toISOString();
    const emergencyLog = [
      at("2026-11-12", "23:30:00"), // the day before the week
      at("2026-11-13", "05:10:00"),
      at("2026-11-16", "13:00:00"),
      at("2026-11-19", "23:59:00"),
      at("2026-11-20", "06:00:00"), // report day, after the week
    ];
    expect(buildCoachContext(sources({ focusLock: { emergencyLog } })).focusLock).toEqual({
      emergencyUnlocks: 3,
    });
    expect(buildCoachContext(sources()).focusLock).toBeNull();
    expect(buildCoachContext(sources({ focusLock: null })).focusLock).toBeNull();
  });
});

describe("buildCoachContext — activity sources", () => {
  const zikrItem = (id: string, categoryId: string): ZikrItem => ({
    id,
    categoryId,
    title: id,
    arabic: "",
    transliteration: "",
    translation: "",
    targetCount: 3,
  });
  const zikr = (zikrId: string, date: string, count: number): ZikrProgress => ({
    id: `${zikrId}-${date}`,
    zikrId,
    date,
    count,
    target: 3,
    completed: count >= 3,
  });

  beforeAll(() => __setZikrItemsForTests([zikrItem("m-1", "morning"), zikrItem("e-1", "evening")]));
  afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

  it("counts adhkar days when the morning or the evening set is complete, inside the range only", () => {
    const ctx = buildCoachContext(
      sources({
        zikrProgress: [
          zikr("m-1", "2026-11-14", 3), // morning done
          zikr("e-1", "2026-11-15", 3), // evening done
          zikr("m-1", "2026-11-16", 1), // started, not done
          zikr("m-1", "2026-01-01", 3), // long before the look-back window
        ],
      }),
    );
    expect(ctx.week.adhkarDays).toBe(2);
    expect(ctx.week.activeDays).toBe(2);
  });

  it("counts selected habits per day and credits Qur'an recitation habits as reading days", () => {
    const ctx = buildCoachContext(
      sources({
        habits: {
          ...EMPTY_SUNNAH_HABITS,
          selected: ["mulk_nightly", "miswak"],
          checks: {
            [habitCheckKey("mulk_nightly", "2026-11-14")]: 1,
            [habitCheckKey("mulk_nightly", "2026-11-15")]: 1,
            [habitCheckKey("miswak", "2026-11-16")]: 1,
            // Earlier week: done, but not in this week's count.
            [habitCheckKey("miswak", "2026-11-06")]: 1,
          },
        },
      }),
    );
    expect(ctx.habits).toEqual([
      { id: "mulk_nightly", doneDays: 2 },
      { id: "miswak", doneDays: 1 },
    ]);
    expect(ctx.week.quranDays).toBe(2);
    expect(ctx.week.activeDays).toBe(3);
    expect(ctx.previousWeeks[0]?.activeDays).toBe(1);
  });

  it("ignores reading stamps that are missing or invalid and practice outside the window", () => {
    const ctx = buildCoachContext(
      sources({
        quranReadingProgress: { 1: {}, 2: { updatedAt: "not a date" } },
        practiceSessionEnds: [new Date(2026, 0, 2, 9).toISOString()],
      }),
    );
    expect(ctx.week.quranDays).toBe(0);
    expect(ctx.previousWeeks.every((w) => w.quranDays === 0)).toBe(true);
  });

  it("counts qaza days only when something was made up, inside the window", () => {
    const ctx = buildCoachContext(
      sources({
        qazaDailyProgress: {
          "2026-11-14": { date: "2026-11-14", completed: { fajr: 0, dhuhr: undefined } },
          "2026-11-15": { date: "2026-11-15", completed: { isha: 1 } },
          "2026-01-01": { date: "2026-01-01", completed: { isha: 4 } },
        },
      } as Partial<CoachSources>),
    );
    expect(ctx.week.activeDays).toBe(1);
  });
});

describe("buildCoachContext — week stats edges", () => {
  it("counts jama only for completed/delayed fard and ignores non-fard congregation logs", () => {
    const ctx = buildCoachContext(
      sources({
        prayerLogs: [
          log("2026-11-14", "fajr", "delayed", { isJama: true }),
          log("2026-11-14", "dhuhr", "missed", { isJama: true }),
          log("2026-11-14", "asr", "completed", { isJama: true, isExcused: true }),
          log("2026-11-14", "witr", "completed", { isJama: true }),
          log("2026-10-01", "isha", "completed", { isJama: true }),
        ],
      }),
    );
    expect(ctx.week.fard.fajr.jama).toBe(1);
    expect(ctx.week.fard.dhuhr.jama).toBe(0);
    expect(ctx.week.fard.asr.jama).toBe(0);
    expect(ctx.week.fard.isha.jama).toBe(0);
  });

  it("counts today's weekday only once something is logged today", () => {
    const today = "2026-11-19"; // Thursday, last day of the week
    const base = weekOf(WEEK, "completed").filter((l) => l.date < today);
    const without = buildCoachContext(sources({ today, prayerLogs: base }));
    expect(without.week.weekdayLevels[4]).toBeNull();
    const withToday = buildCoachContext(
      sources({ today, prayerLogs: [...base, log(today, "fajr", "completed")] }),
    );
    expect(withToday.week.weekdayLevels[4]).toBeCloseTo(0.2);
  });

  it("sums rawatib over counted days, skipping excused days and an empty today", () => {
    const today = "2026-11-19";
    const ctx = buildCoachContext(
      sources({
        today,
        prayerLogs: [
          ...day("2026-11-13", "completed"),
          ...day("2026-11-14", "completed"),
          log("2026-11-14", "fajr_before", "completed"),
          log("2026-11-14", "dhuhr_before", "completed"),
          log("2026-11-15", "fajr_before", "missed"),
          ...day("2026-11-16", "pending", { isExcused: true, excusedReason: "sick" }),
          ...day(today, "completed"),
        ],
      }),
    );
    // Tracked from 11-14 (first rawatib log): 14, 15, 17, 18 count; 16 excused; today empty.
    expect(ctx.week.rawatib).toEqual({ done: 2, possible: 4 * 5, fajrDays: 1 });
  });

  it("counts today's rawatib once one is done", () => {
    const today = "2026-11-19";
    const ctx = buildCoachContext(
      sources({ today, prayerLogs: [log(today, "fajr_before", "completed")] }),
    );
    expect(ctx.week.rawatib).toEqual({ done: 1, possible: 5, fajrDays: 1 });
  });
});

describe("buildCoachContext — summaries", () => {
  it("defaults an unspecified excused reason to sick and picks the most frequent reason", () => {
    const logs = [
      log("2026-11-13", "fajr", "pending", { isExcused: true, excusedReason: "travel" }),
      log("2026-11-14", "fajr", "pending", { isExcused: true }),
      log("2026-11-15", "fajr", "pending", { isExcused: true }),
      log("2026-11-16", "fajr", "pending", { isExcused: true, excusedReason: "travel" }),
      log("2026-11-17", "fajr", "pending", { isExcused: true }),
    ];
    expect(buildCoachContext(sources({ prayerLogs: logs })).excused.dominant).toBe("sick");
    // Travel first and more frequent: a later, rarer reason does not replace it.
    const travelFirst = [
      log("2026-11-13", "fajr", "pending", { isExcused: true, excusedReason: "travel" }),
      log("2026-11-14", "fajr", "pending", { isExcused: true, excusedReason: "travel" }),
      log("2026-11-15", "fajr", "pending", { isExcused: true }),
    ];
    expect(buildCoachContext(sources({ prayerLogs: travelFirst })).excused.dominant).toBe("travel");
  });

  it("leaves non-fard khushu entries out of the averages", () => {
    const ctx = buildCoachContext(
      sources({
        khushu: [
          {
            id: "w",
            date: "2026-11-18",
            prayerId: "witr",
            rating: 4,
            createdAt: "x",
            updatedAt: "x",
          },
        ] as CoachSources["khushu"],
      }),
    );
    expect(ctx.khushu).toEqual({});
  });

  it("is never behind on a finished khatm, or on a plan with no daily pace", () => {
    const finished = buildCoachContext(
      sources({ khatm: { plan: { days: 30, startDate: "2026-10-01" }, read: 6236 } }),
    );
    expect(finished.khatm).toEqual({ hasPlan: true, daysBehind: 0 });
    const noPace = buildCoachContext(
      sources({
        khatm: {
          plan: { days: Number.POSITIVE_INFINITY, startDate: "2026-10-01", unit: "ayah" },
          read: 0,
        },
      }),
    );
    expect(noPace.khatm).toEqual({ hasPlan: true, daysBehind: 0 });
  });

  it("reports qaza without a projection when there is no pace or plan", () => {
    const ctx = buildCoachContext(sources({ qazaCounters: [{ remaining: 5 }, { remaining: -2 }] }));
    expect(ctx.qaza).toEqual({ remaining: 5, madeUpThisWeek: 0, perDay: null, finishDate: null });
    expect(buildCoachContext(sources({ qazaCounters: [{ remaining: 0 }] })).qaza).toBeNull();
  });

  it("maps prefs: home masjid set, missing bedtime as null", () => {
    const ctx = buildCoachContext(
      sources({
        prefs: {
          activeExcusedReason: "travel",
          homeMasjid: { id: "m" } as CoachSources["prefs"]["homeMasjid"],
        },
      }),
    );
    expect(ctx.homeMasjidSet).toBe(true);
    expect(ctx.bedtime).toBeNull();
    expect(ctx.excused.active).toBe("travel");
  });
});
