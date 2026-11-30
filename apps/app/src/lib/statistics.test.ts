import type { PrayerId, PrayerLog, PrayerStatus } from "@munib-tracker/shared/types";

import {
  averageLevel,
  buildStatisticsInsights,
  countSunnahAndJama,
  dailyPoints,
  indexPrayerDays,
  localizedWeekdayName,
  monthlyPoints,
  PERFECT_RUN_INSIGHT_MIN_DAYS,
  periodRange,
  projectQazaFinish,
  type SalahRow,
  salahBreakdown,
  salahExtremes,
  strongestWeekday,
  summarizePeriod,
  summarizeQuranReading,
  sumQazaMadeUp,
  WEAKEST_INSIGHT_MAX_RATE,
} from "./statistics";

const FARD: PrayerId[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];

function log(
  date: string,
  prayerId: PrayerId,
  status: PrayerStatus,
  extra: Partial<PrayerLog> = {},
): PrayerLog {
  return {
    id: `${prayerId}-${date}`,
    prayerId,
    date,
    status,
    updatedAt: `${date}T00:00:00.000Z`,
    source: "manual",
    ...extra,
  };
}

/** A day with every fard set to one status. */
function day(date: string, status: PrayerStatus, extra: Partial<PrayerLog> = {}): PrayerLog[] {
  return FARD.map((p) => log(date, p, status, extra));
}

describe("periodRange", () => {
  it("builds rolling week and month windows with the previous window before them", () => {
    expect(periodRange("week", "2026-11-23")).toEqual({
      from: "2026-11-17",
      to: "2026-11-23",
      previousFrom: "2026-11-10",
      previousTo: "2026-11-16",
    });
    const month = periodRange("month", "2026-11-23");
    expect(month.from).toBe("2026-10-25");
    expect(month.previousTo).toBe("2026-10-24");
    expect(month.previousFrom).toBe("2026-09-25");
  });

  it("uses the calendar year to date, compared with the same span last year", () => {
    expect(periodRange("year", "2026-11-23")).toEqual({
      from: "2026-01-01",
      to: "2026-11-23",
      previousFrom: "2025-01-01",
      previousTo: "2025-11-23",
    });
    expect(periodRange("year", "2028-02-29").previousTo).toBe("2027-02-28");
  });
});

describe("daily points and averages", () => {
  const logs = [
    ...day("2026-11-20", "completed"),
    ...day("2026-11-21", "pending", { isExcused: true, excusedReason: "sick" }),
    log("2026-11-22", "fajr", "completed"),
    log("2026-11-22", "dhuhr", "missed"),
  ];
  const index = indexPrayerDays(logs);

  it("records the first logged date and per-day tallies in one pass", () => {
    expect(index.firstDate).toBe("2026-11-20");
    expect(index.days.get("2026-11-20")?.completed).toBe(5);
    expect(index.days.get("2026-11-21")?.excused).toBe(true);
  });

  it("skips days before tracking began, excused days and an unlogged today", () => {
    const points = dailyPoints(index, "2026-11-18", "2026-11-23", "2026-11-23");
    expect(points.map((p) => p.beforeStart)).toEqual([true, true, false, false, false, false]);
    // Counted: 20th (1.0), 22nd (0.2) — the 23rd is an unlogged today, 21st excused,
    // and the empty 18th/19th predate the first log.
    expect(averageLevel(points)).toBeCloseTo(0.6);
  });

  it("counts a fully unlogged past day as zero once tracking started", () => {
    const points = dailyPoints(index, "2026-11-20", "2026-11-24", "2026-11-25");
    // 20th 1.0, 22nd 0.2, 23rd 0, 24th 0 (21st excused)
    expect(averageLevel(points)).toBeCloseTo(1.2 / 4);
  });

  it("returns null with nothing to average", () => {
    expect(
      averageLevel(dailyPoints(indexPrayerDays([]), "2026-11-01", "2026-11-07", "2026-11-07")),
    ).toBeNull();
  });
});

describe("summarizePeriod", () => {
  it("tallies statuses, perfect days, excused days and the best perfect run", () => {
    const logs = [
      ...day("2026-11-01", "completed"),
      ...day("2026-11-02", "pending", { isExcused: true, excusedReason: "travel" }),
      ...day("2026-11-03", "completed"),
      ...day("2026-11-04", "completed"),
      log("2026-11-05", "fajr", "delayed"),
      log("2026-11-05", "dhuhr", "qaza"),
      log("2026-11-05", "asr", "missed"),
    ];
    const index = indexPrayerDays(logs);
    const summary = summarizePeriod(
      index,
      dailyPoints(index, "2026-11-01", "2026-11-06", "2026-11-07"),
    );
    expect(summary).toMatchObject({
      completed: 15,
      delayed: 1,
      qaza: 1,
      missed: 1,
      perfectDays: 3,
      activeDays: 4,
      excusedDays: 1,
      countedDays: 5,
      // The excused day doesn't break the run of perfect days.
      bestPerfectRun: 3,
      // 5th: 2 fard never logged; 6th: all 5 unlogged.
      unlogged: 7,
    });
  });
});

describe("monthlyPoints", () => {
  it("averages each elapsed month and marks the rest of the year as future", () => {
    const logs = [...day("2026-01-01", "completed"), ...day("2026-02-10", "completed")];
    const months = monthlyPoints(indexPrayerDays(logs), "2026-02-10");
    expect(months[0]?.level).toBeCloseTo(1 / 31);
    expect(months[1]).toMatchObject({ isCurrent: true, future: false });
    expect(months[1]?.level).toBeCloseTo(1 / 10);
    expect(months[2]).toMatchObject({ future: true, level: null });
  });
});

describe("salahBreakdown", () => {
  const logs = [
    log("2026-11-20", "fajr", "missed"),
    log("2026-11-20", "isha", "completed"),
    log("2026-11-21", "fajr", "completed"),
    log("2026-11-21", "isha", "completed"),
    log("2026-11-22", "fajr", "delayed"),
  ];
  const index = indexPrayerDays(logs);
  const points = dailyPoints(index, "2026-11-20", "2026-11-22", "2026-11-22");

  it("rates each salah over its countable days, today only once logged", () => {
    const [fajr, isha] = salahBreakdown(index, points, ["fajr", "isha"]);
    expect(fajr).toMatchObject({ completed: 1, delayed: 1, missed: 1, days: 3 });
    expect(fajr?.onTimeRate).toBeCloseTo(1 / 3);
    // Isha isn't logged today yet — today is left out of its denominator.
    expect(isha).toMatchObject({ completed: 2, days: 2, onTimeRate: 1 });
  });

  it("names the strongest and weakest fard", () => {
    const rows = salahBreakdown(index, points, ["fajr", "isha"]);
    const { strongest, weakest } = salahExtremes(rows);
    expect(strongest?.prayerId).toBe("isha");
    expect(weakest?.prayerId).toBe("fajr");
  });

  it("has no extremes when every salah is equal", () => {
    const even = indexPrayerDays(day("2026-11-20", "completed"));
    const rows = salahBreakdown(
      even,
      dailyPoints(even, "2026-11-20", "2026-11-20", "2026-11-21"),
      FARD,
    );
    expect(salahExtremes(rows)).toEqual({ strongest: null, weakest: null });
  });
});

describe("strongestWeekday", () => {
  it("picks the weekday with the best average across at least two samples", () => {
    // 2026-11-06 and 2026-11-13 are Fridays.
    const logs = [
      ...day("2026-11-06", "completed"),
      ...day("2026-11-13", "completed"),
      log("2026-11-07", "fajr", "completed"),
      log("2026-11-14", "fajr", "completed"),
    ];
    const index = indexPrayerDays(logs);
    expect(strongestWeekday(dailyPoints(index, "2026-11-06", "2026-11-19", "2026-11-20"))).toBe(5);
  });

  it("returns null for a flat or too-short period", () => {
    const index = indexPrayerDays(day("2026-11-06", "completed"));
    expect(
      strongestWeekday(dailyPoints(index, "2026-11-06", "2026-11-08", "2026-11-09")),
    ).toBeNull();
  });
});

describe("qaza", () => {
  const progress = {
    "2026-11-20": { date: "2026-11-20", completed: { fajr: 2, isha: 1 } },
    "2026-11-01": { date: "2026-11-01", completed: { fajr: 3 } },
  };

  it("sums qaza made up in a range", () => {
    expect(sumQazaMadeUp(progress, "2026-11-10", "2026-11-23")).toBe(3);
    expect(sumQazaMadeUp(progress, "2026-11-01", "2026-11-23")).toBe(6);
  });

  it("projects the finish date from the 30-day pace", () => {
    const projection = projectQazaFinish(60, progress, undefined, "2026-11-23");
    // 6 made up in 30 days → 0.2/day → 300 days.
    expect(projection).toMatchObject({ basis: "pace", days: 300, finishDate: "2027-09-19" });
  });

  it("falls back to the daily plan, and is null with no pace or plan or no debt", () => {
    expect(projectQazaFinish(10, {}, { targets: { fajr: 2 } }, "2026-11-23")).toMatchObject({
      basis: "plan",
      days: 5,
    });
    expect(projectQazaFinish(10, {}, undefined, "2026-11-23")).toBeNull();
    expect(projectQazaFinish(0, progress, undefined, "2026-11-23")).toBeNull();
  });
});

describe("summarizeQuranReading", () => {
  it("counts ayahs read and completed surahs, clamping to the surah length", () => {
    const surahs = [
      { number: 1, ayahCount: 7 },
      { number: 2, ayahCount: 286 },
      { number: 112, ayahCount: 4 },
    ];
    expect(
      summarizeQuranReading({ 1: { furthestAyah: 9 }, 2: { furthestAyah: 100 } }, surahs),
    ).toEqual({ ayahsRead: 107, totalAyahs: 297, surahsStarted: 2, surahsCompleted: 1 });
  });
});

describe("rawatib keep fard rates rawatib-free (NF-3.1)", () => {
  const RAWATIB: PrayerId[] = [
    "fajr_before",
    "dhuhr_before",
    "dhuhr_after",
    "maghrib_after",
    "isha_after",
  ];
  const rawatibDay = (date: string) => RAWATIB.map((p) => log(date, p, "completed"));

  it("adding rawatib changes no fard tally, point, summary or breakdown", () => {
    const today = "2026-03-10";
    const fard = [...day("2026-03-08", "completed"), ...day("2026-03-09", "missed")];
    const withRawatib = [...fard, ...rawatibDay("2026-03-08"), ...rawatibDay("2026-03-09")];
    const a = indexPrayerDays(fard);
    const b = indexPrayerDays(withRawatib);
    const pa = dailyPoints(a, "2026-03-07", today, today);
    const pb = dailyPoints(b, "2026-03-07", today, today);
    expect(pb).toEqual(pa);
    expect(summarizePeriod(b, pb)).toEqual(summarizePeriod(a, pa));
    expect(salahBreakdown(b, pb, FARD)).toEqual(salahBreakdown(a, pa, FARD));
  });

  it("a rawatib-only day neither starts tracking nor makes today countable", () => {
    const today = "2026-03-10";
    const index = indexPrayerDays([
      ...day("2026-03-09", "completed"),
      ...rawatibDay(today),
      ...rawatibDay("2026-03-01"),
    ]);
    expect(index.firstDate).toBe("2026-03-09");
    const points = dailyPoints(index, "2026-03-09", today, today);
    expect(points.find((p) => p.isToday)?.hasLogs).toBe(false);
    expect(averageLevel(points)).toBe(1);
  });

  it("rates each rawatib row over the rawatib cells", async () => {
    const { rawatibConsistency } = await import("@munib-tracker/shared/utils");
    const { rawatibBreakdown } = await import("./statistics");
    const today = "2026-03-10";
    const logs = [
      log("2026-03-08", "fajr_before", "completed"),
      log("2026-03-09", "dhuhr_after", "completed"),
    ];
    const cells = rawatibConsistency(logs, "2026-03-07", today, today);
    const rows = rawatibBreakdown(indexPrayerDays(logs), cells, ["fajr_before", "dhuhr_after"]);
    expect(rows.map((r) => [r.prayerId, r.completed, r.days])).toEqual([
      ["fajr_before", 1, 2],
      ["dhuhr_after", 1, 2],
    ]);
  });
});

describe("countSunnahAndJama", () => {
  const range = { from: "2026-03-01", to: "2026-03-07" };

  it("counts completed voluntary salah per prayer and other jama'ah salah", () => {
    const result = countSunnahAndJama(
      [
        log("2026-03-01", "tahajjud", "completed"),
        log("2026-03-02", "tahajjud", "completed"),
        log("2026-03-02", "duha", "completed"),
        log("2026-03-02", "fajr", "completed", { isJama: true }),
        log("2026-03-03", "isha", "completed", { isJama: true }),
        // A sunnah prayed in jama'ah counts as sunnah only.
        log("2026-03-03", "ishraq", "completed", { isJama: true }),
      ],
      range,
    );
    expect(Object.fromEntries(result.counts)).toEqual({ tahajjud: 2, duha: 1, ishraq: 1 });
    expect(result.jama).toBe(2);
  });

  it("skips logs outside the range and anything not completed", () => {
    const result = countSunnahAndJama(
      [
        log("2026-02-28", "tahajjud", "completed"),
        log("2026-03-08", "fajr", "completed", { isJama: true }),
        log("2026-03-04", "duha", "delayed"),
        log("2026-03-04", "dhuhr", "missed", { isJama: true }),
        log("2026-03-07", "asr", "completed"),
      ],
      range,
    );
    expect(result.counts.size).toBe(0);
    expect(result.jama).toBe(0);
  });
});

describe("buildStatisticsInsights", () => {
  const row = (prayerId: PrayerId, onTimeRate: number | null): SalahRow => ({
    prayerId,
    completed: 0,
    delayed: 0,
    qaza: 0,
    missed: 0,
    days: 7,
    onTimeRate,
  });
  const quiet = { bestPerfectRun: 0, excusedDays: 0 };

  it("returns no insights for an uneventful period", () => {
    expect(
      buildStatisticsInsights({
        extremes: { strongest: null, weakest: null },
        bestWeekday: null,
        periodSummary: quiet,
      }),
    ).toEqual([]);
  });

  it("lists every insight in display order with rounded percentages", () => {
    expect(
      buildStatisticsInsights({
        extremes: { strongest: row("fajr", 0.956), weakest: row("isha", 0.424) },
        bestWeekday: 5,
        periodSummary: { bestPerfectRun: 3, excusedDays: 2 },
      }),
    ).toEqual([
      { key: "strongest", tone: "success", prayerId: "fajr", percent: 96 },
      { key: "weakest", tone: "warning", prayerId: "isha", percent: 42 },
      { key: "weekday", tone: "info", weekday: 5 },
      { key: "run", tone: "warning", days: 3 },
      { key: "excused", tone: "info", days: 2 },
    ]);
  });

  it.each([
    [WEAKEST_INSIGHT_MAX_RATE - 0.01, true],
    [WEAKEST_INSIGHT_MAX_RATE, false],
    [0.95, false],
  ])("calls out the weakest fard at a %s on-time rate: %s", (rate, shown) => {
    const keys = buildStatisticsInsights({
      extremes: { strongest: row("fajr", 1), weakest: row("asr", rate) },
      bestWeekday: null,
      periodSummary: quiet,
    }).map((insight) => insight.key);
    expect(keys.includes("weakest")).toBe(shown);
  });

  it.each([
    [PERFECT_RUN_INSIGHT_MIN_DAYS - 1, false],
    [PERFECT_RUN_INSIGHT_MIN_DAYS, true],
  ])("calls out a perfect run of %s days: %s", (days, shown) => {
    const keys = buildStatisticsInsights({
      extremes: { strongest: null, weakest: null },
      bestWeekday: null,
      periodSummary: { bestPerfectRun: days, excusedDays: 0 },
    }).map((insight) => insight.key);
    expect(keys).toEqual(shown ? ["run"] : []);
  });
});

describe("localizedWeekdayName", () => {
  it.each([
    [0, "Sunday"],
    [3, "Wednesday"],
    [6, "Saturday"],
  ])("names weekday %s", (weekday, name) => {
    expect(localizedWeekdayName(weekday, "en")).toBe(name);
  });
});

describe("statistics edge branches", () => {
  function point(date: string, overrides: Partial<ReturnType<typeof dailyPoints>[number]> = {}) {
    return {
      date,
      level: 0,
      excused: false,
      beforeStart: false,
      isToday: false,
      hasLogs: true,
      ...overrides,
    };
  }

  it("tracks nafl-only days without counting them as fard activity", () => {
    const index = indexPrayerDays([log("2026-03-01", "tahajjud", "completed")]);
    const day1 = index.days.get("2026-03-01");
    expect(day1?.tracked).toBe(true);
    expect(day1?.completed).toBe(0);
    expect(index.firstDate).toBe("2026-03-01");
    const summary = summarizePeriod(index, [point("2026-03-01")]);
    expect(summary.activeDays).toBe(0);
    expect(summary.unlogged).toBe(FARD.length);
  });

  it("tallies qaza, missed and pending statuses per salah", () => {
    const index = indexPrayerDays([
      log("2026-03-01", "fajr", "qaza"),
      log("2026-03-02", "fajr", "missed"),
      log("2026-03-03", "fajr", "pending"),
    ]);
    const [row] = salahBreakdown(
      index,
      [point("2026-03-01"), point("2026-03-02"), point("2026-03-03")],
      ["fajr"],
    );
    expect(row).toMatchObject({ completed: 0, delayed: 0, qaza: 1, missed: 1, days: 3 });
    expect(row?.onTimeRate).toBe(0);
  });

  it("treats missing qaza counts and plan targets as zero", () => {
    expect(
      sumQazaMadeUp(
        { "2026-03-01": { date: "2026-03-01", completed: { fajr: 2, isha: undefined } } } as never,
        "2026-03-01",
        "2026-03-01",
      ),
    ).toBe(2);
    expect(
      projectQazaFinish(10, {}, { targets: { fajr: 2, isha: undefined } }, "2026-03-01"),
    ).toEqual({ perDay: 2, basis: "plan", days: 5, finishDate: "2026-03-06" });
  });
  it("leaves rates empty with no countable days and skips the open day's unlogged fard", async () => {
    const { rawatibBreakdown } = await import("./statistics");
    const index = indexPrayerDays([log("2026-03-02", "fajr", "completed")]);
    const today = point("2026-03-02", { isToday: true, hasLogs: true });
    expect(summarizePeriod(index, [today])).toMatchObject({ countedDays: 1, unlogged: 0 });

    const [fard] = salahBreakdown(index, [point("2026-03-01", { excused: true })], ["fajr"]);
    expect(fard?.onTimeRate).toBeNull();
    const [sunnah] = rawatibBreakdown(
      index,
      [
        {
          date: "2026-03-01",
          done: 0,
          total: 1,
          complete: false,
          excused: true,
          beforeStart: false,
          isToday: false,
        },
      ],
      ["fajr_before"],
    );
    expect(sunnah).toMatchObject({ days: 0, onTimeRate: null });
  });

  it("has no extremes with fewer than two rated fard", () => {
    const row: SalahRow = {
      prayerId: "fajr",
      completed: 1,
      delayed: 0,
      qaza: 0,
      missed: 0,
      days: 1,
      onTimeRate: 1,
    };
    expect(salahExtremes([row])).toEqual({ strongest: null, weakest: null });
  });

  it("ignores uncountable days when picking the strongest weekday", () => {
    // 2026-03-01 and 2026-03-08 are Sundays; 2026-03-02 / 09 Mondays.
    const points = [
      point("2026-03-01", { level: 1 }),
      point("2026-03-08", { level: 1 }),
      point("2026-03-02", { level: 0.2 }),
      point("2026-03-09", { level: 0.2 }),
      point("2026-03-03", { level: 1, beforeStart: true }),
      point("2026-03-10", { level: 1, excused: true }),
    ];
    expect(strongestWeekday(points)).toBe(0);
  });
});
