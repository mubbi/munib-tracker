import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { VoluntaryFastEntry, VoluntaryFastingMap } from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";

import {
  hijriToGregorian,
  resetHijriAdjustmentCacheForTests,
  setHijriAdjustment,
  setHijriObserver,
} from "@/lib/hijri";
import { preferencesStore } from "@/stores/preferences-store";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";

import {
  classifyDate,
  fastingCalendarContext,
  fastingDaysForRange,
  isIntendedFast,
  upcomingFastingDays,
} from "./calendar";
import { buildFastingContext } from "./context";
import { computeVoluntaryFastingStats, fastingHistory } from "./stats";

const key = (y: number, m: number, d: number) => getLocalDateString(hijriToGregorian(y, m, d));

const entry = (
  status: VoluntaryFastEntry["status"],
  extra: Partial<VoluntaryFastEntry> = {},
): VoluntaryFastEntry => ({ status, updatedAt: "2026-07-01T00:00:00.000Z", ...extra });

beforeEach(() => {
  setHijriObserver(null);
  setHijriAdjustment(null);
  resetHijriAdjustmentCacheForTests();
  voluntaryFastingStore.setState({ entries: {}, isReady: true });
  preferencesStore.setState({ prefs: { ...DEFAULT_USER_PREFERENCES, madhhab: "hanafi" } });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("computeVoluntaryFastingStats", () => {
  const ctx = buildFastingContext({ ...DEFAULT_USER_PREFERENCES, madhhab: "hanafi" });
  const today = key(1448, 3, 20);

  it("counts every bucket and skips tombstones / non-kept entries", () => {
    const ashuraLastYear = key(1447, 1, 10);
    const recentQaza = key(1448, 3, 15); // White Day, inside the last 30 days
    const entries: VoluntaryFastingMap = {
      [key(1448, 3, 10)]: entry("fasted", { deleted: true }),
      [key(1448, 3, 12)]: entry("intended"), // past plan — not upcoming
      [key(1448, 3, 25)]: entry("intended"), // upcoming plan
      [key(1448, 3, 26)]: entry("broken"),
      [recentQaza]: entry("fasted", { asQaza: true }),
      [ashuraLastYear]: entry("fasted"),
      [key(1448, 3, 22)]: entry("fasted"), // logged ahead of today: not in last 30 days
    };
    const stats = computeVoluntaryFastingStats(entries, ctx, today);
    expect(stats.totalFasted).toBe(3);
    expect(stats.qazaFasted).toBe(1);
    expect(stats.last30Days).toBe(1);
    expect(stats.thisHijriYear).toBe(2);
    expect(stats.upcomingIntended).toBe(1);
    expect(stats.byKind.white_day).toBe(1);
    expect(stats.byKind.ashura).toBe(1);
    expect(stats.byKind.muharram).toBe(1);
  });

  it("returns zeroed stats for an empty log", () => {
    expect(computeVoluntaryFastingStats({}, ctx, today)).toEqual({
      totalFasted: 0,
      qazaFasted: 0,
      thisHijriYear: 0,
      last30Days: 0,
      upcomingIntended: 0,
      byKind: {},
      shawwalSix: 0,
      dhulHijjahNine: 0,
    });
  });
});

describe("fastingHistory", () => {
  const entries: VoluntaryFastingMap = {
    "2026-07-02": entry("fasted"),
    "2026-07-05": entry("intended"),
    "2026-07-03": entry("fasted", { deleted: true }),
    "2026-07-01": entry("broken"),
    "2026-07-04": entry("fasted"),
  };

  it("lists live entries newest first", () => {
    expect(fastingHistory(entries).map((row) => row.date)).toEqual([
      "2026-07-05",
      "2026-07-04",
      "2026-07-02",
      "2026-07-01",
    ]);
  });

  it("caps the list at the limit and keeps the entry payload", () => {
    const rows = fastingHistory(entries, 2);
    expect(rows).toEqual([
      { date: "2026-07-05", entry: entries["2026-07-05"] },
      { date: "2026-07-04", entry: entries["2026-07-04"] },
    ]);
  });
});

describe("calendar defaults read the live stores", () => {
  it("classifyDate uses the stored prefs (Eid is blocking)", () => {
    expect(classifyDate(key(1448, 10, 1)).blocking).toBe(true);
    expect(classifyDate(key(1448, 12, 9)).kinds).toContain("arafah");
  });

  it("fastingCalendarContext picks up the stored log", () => {
    const day = key(1448, 3, 5);
    voluntaryFastingStore.setState({ entries: { [day]: entry("intended") }, isReady: true });
    expect(fastingCalendarContext().entries).toHaveProperty(day);
    expect(isIntendedFast(day)).toBe(true);
    expect(isIntendedFast(key(1448, 3, 6))).toBe(false);
  });

  it("fastingDaysForRange covers an inclusive range with the default context", () => {
    const days = fastingDaysForRange("2026-07-01", "2026-07-03");
    expect(days.map((d) => d.date)).toEqual(["2026-07-01", "2026-07-02", "2026-07-03"]);
  });

  it("upcomingFastingDays defaults to 30 days from today", () => {
    jest.useFakeTimers({ now: new Date(2026, 6, 10, 12) });
    const days = upcomingFastingDays();
    expect(days).toHaveLength(30);
    expect(days[0]?.date).toBe("2026-07-10");
    expect(days[29]?.date).toBe("2026-08-08");
  });

  it("upcomingFastingDays honours an explicit length and start", () => {
    const days = upcomingFastingDays(3, "2026-12-30");
    expect(days.map((d) => d.date)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });
});
