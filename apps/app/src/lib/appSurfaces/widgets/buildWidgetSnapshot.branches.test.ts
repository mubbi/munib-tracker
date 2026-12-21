import { getLocalDateString } from "@munib-tracker/shared/utils";

import * as adhkarSession from "@/lib/adhkar-session";
import {
  adhkarHeadline,
  afterSalahTasbeehSteps,
  buildWidgetSnapshot,
  formatUpdatedAgo,
  pickDueAdhkarSet,
} from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import type { WidgetAdhkarSet } from "@/lib/appSurfaces/widgets/types";
import * as dailyHadithModule from "@/lib/daily-hadith";
import * as islamicEvents from "@/lib/islamic-events";
import { expectedAyahsByToday } from "@/lib/khatm";
import * as locationModule from "@/lib/location";
import { computeLocationPrayerTimes, DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import { getRamadanInfo } from "@/lib/ramadan";
import { prayerDayAnchor } from "@/lib/timezone-anchor";
import { zikrByCategory } from "@/lib/zikr";
import { __resetZikrListsForTests, setZikrListsSnapshot, zikrRef } from "@/lib/zikr-lists";
import { buildHadithItem } from "@/test-support/fixtures/hadith";
import { buildCustomZikrList } from "@/test-support/fixtures/zikr";

const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ""));

const MAKKAH: StoredLocation = { ...DEFAULT_LOCATION, timeZone: "Asia/Riyadh" };
/** Tromsø: polar night in January, midnight sun from mid-May to late July. */
const TROMSO: StoredLocation = {
  ...DEFAULT_LOCATION,
  latitude: 69.65,
  longitude: 18.96,
  label: "Tromsø",
  timeZone: "Europe/Oslo",
  // No polar estimate: these cases assert what happens when a time is missing.
  polarMethod: "unavailable",
};

type Input = Parameters<typeof buildWidgetSnapshot>[0];

function build(overrides: Partial<Input> = {}) {
  return buildWidgetSnapshot({
    location: MAKKAH,
    locationDenied: false,
    locale: "en",
    translationLocale: "en",
    calendar: "hijri",
    timeFormat: "24",
    theme: { isDark: false, primaryColor: "#059669", followsSystem: true },
    salahCompleted: 0,
    salahTotal: 5,
    prayerStatus: {},
    streakDays: 0,
    qazaRemaining: 0,
    qazaCompletedToday: 0,
    qazaTargetToday: 0,
    khatmPlan: null,
    khatmAyahsRead: 0,
    tasbeehToday: null,
    fridayChecklistDone: {},
    t: t as Input["t"],
    now: new Date("2026-07-06T09:00:00.000Z"),
    ...overrides,
  });
}

/** Prayer instants of `location` for the location-local day containing `day`. */
function timesOn(location: StoredLocation, day: Date) {
  return computeLocationPrayerTimes(location, prayerDayAnchor(day, location.timeZone));
}

const MINUTE = 60_000;

afterEach(() => {
  jest.restoreAllMocks();
});

describe("formatUpdatedAgo", () => {
  it("formats ages under an hour in minutes, and under a minute as just now", () => {
    expect(formatUpdatedAgo(new Date(Date.now() - 5 * MINUTE).toISOString(), t as never)).toBe(
      "Updated 5m ago",
    );
    expect(formatUpdatedAgo(new Date().toISOString(), t as never)).toBe("Updated just now");
  });
});

describe("afterSalahTasbeehSteps", () => {
  it("uses an empty transliteration when the phrase has none", () => {
    const steps = afterSalahTasbeehSteps(
      (id) =>
        ({ id, categoryId: "after_prayer", title: id, arabic: "ar", translation: "" }) as never,
    );
    expect(steps).toHaveLength(3);
    expect(steps.every((step) => step.transliteration === "")).toBe(true);
  });
});

describe("pickDueAdhkarSet / adhkarHeadline", () => {
  const set = (key: string, start: number, end: number): WidgetAdhkarSet => ({
    key,
    title: key,
    completed: 0,
    total: 3,
    progressLabel: `0/3 ${key}`,
    startMs: start,
    endMs: end,
    nextLabel: `next ${key}`,
    deepLink: key,
  });
  const section = {
    title: "Adhkar",
    dueLabel: "Due now",
    allDoneLabel: "All caught up",
  };

  it("picks the earliest set still to open", () => {
    const sets = [set("evening", 300, 400), set("dhuhr", 200, 300)];
    expect(pickDueAdhkarSet(sets, 100)).toEqual({ kind: "next", set: sets[1] });
  });

  it("headlines the next set with its own label and the fallback link", () => {
    expect(
      adhkarHeadline({ ...section, sets: [set("evening", 300, 400)] }, 100, "app://zikr"),
    ).toEqual({
      summary: "next evening",
      deepLink: "app://zikr",
      lockScreenLine: "evening",
      lockScreenDetail: "next evening",
      accessibilityLabel: "Adhkar. evening. next evening",
    });
  });

  it("falls back to the section title and caught-up label when nothing is left", () => {
    expect(adhkarHeadline({ ...section, sets: [] }, 100, "app://zikr")).toEqual({
      summary: "All caught up",
      deepLink: "app://zikr",
      lockScreenLine: "Adhkar",
      lockScreenDetail: "All caught up",
      accessibilityLabel: "Adhkar. Adhkar. All caught up",
    });
  });
});

describe("khatm pace labels", () => {
  const now = new Date("2026-07-06T09:00:00.000Z");
  const plan = { startDate: getLocalDateString(now), days: 30, unit: "ayah" as const };

  it("labels reading beyond today's share as ahead", () => {
    const snapshot = build({ now, khatmPlan: plan, khatmAyahsRead: 1000 });
    expect(snapshot.khatm.paceLabel).toBe("Ahead");
  });

  it("labels reading exactly today's share as on track", () => {
    const read = expectedAyahsByToday(plan, getLocalDateString(now));
    const snapshot = build({ now, khatmPlan: plan, khatmAyahsRead: read });
    expect(snapshot.khatm.paceLabel).toBe("On track");
  });
});

describe("daily hadith fallbacks", () => {
  it("asks to open the app when no daily hadith is loaded", () => {
    jest.spyOn(dailyHadithModule, "dailyHadith").mockReturnValue(undefined);
    const { dailyHadith } = build();
    expect(dailyHadith.meaning).toBe("Open the app to sync");
    expect(dailyHadith.arabic).toBe("");
    expect(dailyHadith.reference).toBe("");
    expect(dailyHadith.summary).toBe("Open the app to sync");
    expect(dailyHadith.lockScreenLine).toBe("Daily hadith");
  });

  it("truncates a long meaning and tolerates a missing Arabic text and reference", () => {
    const english = `${"word ".repeat(60)}end`;
    jest
      .spyOn(dailyHadithModule, "dailyHadith")
      .mockReturnValue(
        buildHadithItem({ english, arabic: undefined, reference: undefined } as never),
      );
    const { dailyHadith } = build();
    expect(dailyHadith.meaning.length).toBe(160);
    expect(dailyHadith.meaning.endsWith("…")).toBe(true);
    expect(dailyHadith.arabic).toBe("");
    expect(dailyHadith.reference).toBe("");
    expect(dailyHadith.summary.length).toBe(90);
    expect(dailyHadith.lockScreenLine).toBe("Daily hadith");
  });

  it("keeps a short meaning as written", () => {
    jest
      .spyOn(dailyHadithModule, "dailyHadith")
      .mockReturnValue(
        buildHadithItem({ english: "  Short   and   sweet ", reference: "Muslim 1" }),
      );
    const { dailyHadith } = build();
    expect(dailyHadith.meaning).toBe("Short and sweet");
    expect(dailyHadith.summary).toBe("Muslim 1");
  });
});

describe("Islamic events", () => {
  it("labels an event happening today as today", () => {
    const upcoming = islamicEvents.getUpcomingEvents("2026-07-06", 1, MAKKAH.timeZone)[0];
    expect(upcoming).toBeDefined();
    const snapshot = build({ now: new Date(`${upcoming.date}T09:00:00.000Z`) });
    expect(snapshot.events.items[0]).toMatchObject({ id: upcoming.id, relativeLabel: "Today" });
    expect(snapshot.events.lockScreenDetail.startsWith("Today · ")).toBe(true);
  });

  it("falls back to the section title without upcoming events", () => {
    jest.spyOn(islamicEvents, "getUpcomingEvents").mockReturnValue([]);
    const { events } = build();
    expect(events.items).toEqual([]);
    expect(events.summary).toBe("Islamic events");
    expect(events.lockScreenLine).toBe("Islamic events");
    expect(events.lockScreenDetail).toBe("");
    expect(events.accessibilityLabel).toBe("Islamic events");
  });
});

describe("adhkar day windows", () => {
  it("before Fajr, lists last night's sets ending at today's Fajr", () => {
    const day = new Date("2026-07-06T09:00:00.000Z");
    const todays = timesOn(MAKKAH, day);
    const now = new Date(todays.fajr.getTime() - 30 * MINUTE);
    const { adhkar } = build({ now });
    expect(adhkar.sets.length).toBeGreaterThan(0);
    const sleep = adhkar.sets.find((set) => set.key === "before_sleep");
    expect(sleep?.endMs).toBe(todays.fajr.getTime());
    expect(sleep?.startMs).toBeLessThan(now.getTime());
  });

  it("has no sets when the times of the day cannot be computed (polar night)", () => {
    const { adhkar } = build({ location: TROMSO, now: new Date("2026-01-05T11:00:00.000Z") });
    expect(adhkar.sets).toEqual([]);
    expect(adhkar.lockScreenLine).toBe("Adhkar");
  });

  it("has no sets before Fajr when the previous day's times cannot be computed", () => {
    const day = new Date("2026-07-26T10:00:00.000Z");
    const todays = timesOn(TROMSO, day);
    expect(Number.isNaN(todays.fajr.getTime())).toBe(false);
    const { adhkar } = build({ location: TROMSO, now: new Date(todays.fajr.getTime() - MINUTE) });
    expect(adhkar.sets).toEqual([]);
  });

  it("closes open-ended sets a day after Fajr when tomorrow's times cannot be computed", () => {
    const day = new Date("2026-05-17T10:00:00.000Z");
    const todays = timesOn(TROMSO, day);
    expect(Number.isNaN(todays.fajr.getTime())).toBe(false);
    const { adhkar } = build({ location: TROMSO, now: new Date(todays.dhuhr.getTime() + MINUTE) });
    const sleep = adhkar.sets.find((set) => set.key === "before_sleep");
    expect(sleep?.endMs).toBe(todays.fajr.getTime() + 86_400_000);
  });

  it("has no sets when the prayer-time calculation throws", () => {
    const actual = locationModule.computeLocationPrayerTimes;
    jest
      .spyOn(locationModule, "computeLocationPrayerTimes")
      .mockImplementationOnce(() => {
        throw new Error("bad method");
      })
      .mockImplementation(actual);
    const snapshot = build();
    expect(snapshot.adhkar.sets).toEqual([]);
    expect(snapshot.schedule.rows).toHaveLength(5);
  });

  it("skips sets with no adhkar or without a window", () => {
    const actualProgress = adhkarSession.sessionProgress;
    const actualWindow = adhkarSession.adhkarWindow;
    jest
      .spyOn(adhkarSession, "sessionProgress")
      .mockImplementation((items, counts, scope) =>
        scope?.categoryId === "morning"
          ? { completed: 0, total: 0, done: false }
          : actualProgress(items, counts, scope),
      );
    jest
      .spyOn(adhkarSession, "adhkarWindow")
      .mockImplementation((scope, times) =>
        scope.categoryId === "evening" ? {} : actualWindow(scope, times),
      );
    const keys = build().adhkar.sets.map((set) => set.key);
    expect(keys).not.toContain("morning");
    expect(keys).not.toContain("evening");
    expect(keys).toContain("before_sleep");
  });
});

describe("own adhkar lists on the widget", () => {
  const day = new Date("2026-07-06T09:00:00.000Z");
  const times = timesOn(MAKKAH, day);

  function withLists(...lists: ReturnType<typeof buildCustomZikrList>[]) {
    setZikrListsSnapshot({ customizations: {}, lists, adhkar: [] });
  }
  const recitable = () => [{ ref: zikrRef(zikrByCategory("morning")[0]?.id ?? ""), target: 1 }];
  afterEach(() => __resetZikrListsForTests());

  it("opens a list with a daily time from that time until the next Fajr", () => {
    withLists(
      buildCustomZikrList({
        id: "zl",
        title: "Commute",
        items: recitable(),
        reminderTime: "20:00",
      }),
      buildCustomZikrList({ id: "untimed", items: recitable() }),
    );
    const { adhkar } = build({ now: new Date(times.dhuhr.getTime() + MINUTE) });
    const list = adhkar.sets.find((set) => set.key === "list:zl");

    // 20:00 in Makkah (UTC+3).
    expect(list?.startMs).toBe(Date.parse("2026-07-06T17:00:00.000Z"));
    expect(list?.endMs).toBe(timesOn(MAKKAH, new Date("2026-07-07T09:00:00.000Z")).fajr.getTime());
    expect(list).toMatchObject({ title: "Commute", completed: 0, total: 1 });
    expect(list?.deepLink).toContain("/zikr/session/anytime?list=zl");
    // No time: never "due", so not on the widget.
    expect(adhkar.sets.some((set) => set.key === "list:untimed")).toBe(false);
  });

  it("puts a time before Fajr at the night end of the adhkar day", () => {
    withLists(buildCustomZikrList({ id: "zl", items: recitable(), reminderTime: "02:30" }));
    const { adhkar } = build({ now: new Date(times.dhuhr.getTime() + MINUTE) });

    expect(adhkar.sets.find((set) => set.key === "list:zl")?.startMs).toBe(
      Date.parse("2026-07-06T23:30:00.000Z"),
    );
  });
});

describe("current Salah and Ramadan fields", () => {
  const day = new Date("2026-07-06T09:00:00.000Z");
  const times = timesOn(MAKKAH, day);

  it("offers the running obligatory Salah", () => {
    const now = new Date(times.asr.getTime() + 10 * MINUTE);
    const { nextPrayer } = build({ now });
    expect(nextPrayer.currentPrayerId).toBe("asr");
    expect(nextPrayer.currentPrayerAtMs).toBe(times.asr.getTime());
    expect(nextPrayer.currentPrayerTime.length).toBeGreaterThan(0);
    expect(nextPrayer.currentPrayerTimeLabel).toBe(`at ${nextPrayer.currentPrayerTime}`);
  });

  it("offers no running Salah between sunrise and Dhuhr", () => {
    const now = new Date(times.sunrise.getTime() + 10 * MINUTE);
    const { nextPrayer } = build({ now });
    expect(nextPrayer.currentPrayerId).toBe("");
    expect(nextPrayer.currentPrayerName).toBe("");
    expect(nextPrayer.currentPrayerTime).toBe("");
    expect(nextPrayer.currentPrayerTimeLabel).toBe("");
    expect(nextPrayer.currentPrayerAtMs).toBe(0);
  });

  it("counts down to the end of Suhoor before Fajr", () => {
    const now = new Date(times.fajr.getTime() - 30 * MINUTE);
    const { ramadan } = build({ now });
    expect(ramadan.targetTimeMs).toBe(times.fajr.getTime());
    expect(ramadan.minutesUntil).toBe(30);
    expect(ramadan.countdownLabel.startsWith("Suhoor ends in")).toBe(true);
    expect(ramadan.lockScreenLine.startsWith("Iftar · ")).toBe(true);
  });

  it("counts down to Iftar during the day", () => {
    const now = new Date(times.maghrib.getTime() - 60 * MINUTE);
    const { ramadan } = build({ now });
    expect(ramadan.targetTimeMs).toBe(times.maghrib.getTime());
    expect(ramadan.countdownLabel.startsWith("Iftar in")).toBe(true);
  });

  it("reports the fast as complete after Iftar", () => {
    const now = new Date(times.maghrib.getTime() + 30 * MINUTE);
    const { ramadan } = build({ now });
    expect(ramadan.countdownLabel).toBe("Fast complete for today");
    expect(ramadan.minutesUntil).toBe(0);
    expect(ramadan.lockScreenLine.startsWith("Suhoor ends · ")).toBe(true);
    expect(ramadan.isRamadan).toBe(false);
    expect(ramadan.title).toBe("Suhoor & Iftar");
    expect(ramadan.dayLabel).toBe("Suhoor & Iftar");
  });

  it("shows the Ramadan day during Ramadan", () => {
    const now = new Date("2026-03-01T09:00:00.000Z");
    const info = getRamadanInfo(MAKKAH, now);
    expect(info.isRamadan).toBe(true);
    const { ramadan } = build({ now });
    expect(ramadan.isRamadan).toBe(true);
    expect(ramadan.title).toBe("Ramadan");
    expect(ramadan.dayLabel).toBe(`Day ${info.day} of ${info.totalDays}`);
  });
});
