import { DEFAULT_NOTIFICATION_PREFERENCES } from "@munib-tracker/shared/constants";
import type { UserPreferences } from "@munib-tracker/shared/types";

import { ADHAN_STYLES } from "@/lib/adhan-audio";
import { computeLocationPrayerTimes, DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import { ADHAN_NOTIFICATION_SOUNDS } from "@/lib/notifications/adhan-sounds";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import {
  buildReminders,
  FARD_SCHEDULE_DAYS_AHEAD,
  fillSpareBudget,
  hasOutstandingQazaDebt,
  isQazaReminderId,
  MAX_PENDING_REMINDERS,
  SCHEDULE_DAYS_AHEAD,
  summarizeReminders,
  trimRemindersToBudget,
} from "@/lib/notifications/build-reminders";
import { computePrayerTimes } from "@/lib/prayer-times";
import { buildReminder } from "@/test-support/fixtures/notifications";

/** Same coords as the seeded fallback, but marked as a real fix so prayer reminders schedule. */
const SET_LOCATION: StoredLocation = {
  ...DEFAULT_LOCATION,
  source: "device",
  updatedAt: "2026-07-01T00:00:00.000Z",
};

const basePrefs: UserPreferences = {
  locale: "en",
  translationLocale: "en",
  timeFormat: "24",
  bedtime: "22:30",
  notificationPrefs: {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    masterEnabled: true,
    prayer: true,
    sunnahPrayer: true,
    beforePrayer: true,
    afterPrayer: true,
    afterAzan: true,
  },
  prayerAlerts: {},
  fontPrefs: {
    arabic: {},
    translation: {},
  },
  favoriteZikrIds: [],
  favoriteZikrOrder: [],
  hasCompletedOnboarding: true,
};

// buildReminders derives each day from `new Date()` (with the clock set to noon),
// so pin the wall clock to a fixed instant to make the computed prayer times
// deterministic. An explicit `Z` fixes the *instant*; the code and the assertion
// both interpret the resulting local day identically, so the test is stable
// across time zones without asserting a hard-coded local hour.
const FIXED_NOW = new Date("2026-07-03T09:00:00.000Z");

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("buildReminders", () => {
  it("arms one daily reminder per own adhkar list that has a time", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION, FIXED_NOW, {
      zikrListReminders: [
        { id: "zl", title: "Commute", time: "07:15" },
        { id: "untitled", title: "", time: "21:00" },
      ],
    });
    const lists = reminders.filter((item) => item.id.startsWith("zikrList:"));

    expect(lists).toEqual([
      expect.objectContaining({
        id: "zikrList:zl",
        title: "Commute",
        body: "Time for your adhkar list.",
        channelId: "zikr",
        repeat: "daily",
        route: "/zikr/session/anytime?list=zl",
      }),
      expect.objectContaining({ id: "zikrList:untitled", title: "Adhkar list" }),
    ]);
    // Ranked with the built-in adhkar nudges (§11 tier 3), just after them.
    const morning = reminders.find((item) => item.id === "morningZikr");
    expect(lists[0]?.priority).toBeGreaterThan(morning?.priority ?? Number.POSITIVE_INFINITY);
  });

  it("skips Salah/Adhan reminders while location is still the Makkah default", () => {
    const reminders = buildReminders(basePrefs, DEFAULT_LOCATION);
    const ids = reminders.map((item) => item.id.split(":")[0]);
    expect(ids).not.toContain("prayer");
    expect(ids).not.toContain("afterAzan");
    expect(ids).not.toContain("beforePrayer");
    expect(ids).not.toContain("afterPrayer");
    // Wall-clock nudges still schedule.
    expect(ids).toContain("morningZikr");
  });

  it("anchors Salah reminders on the `now` it is given, not the wall clock", () => {
    // Regression: the Salah days were derived from `new Date()`, so a build for
    // another instant mixed today's Salah with that instant's other nudges.
    const later = new Date(2026, 7, 20, 4, 0);
    const prayerIds = buildReminders(basePrefs, SET_LOCATION, later)
      .map((item) => item.id)
      .filter((id) => id.startsWith("prayer:"));
    expect(prayerIds).toContain("prayer:dhuhr:2026-08-21");
    expect(prayerIds.some((id) => id.includes("2026-07-"))).toBe(false);
  });

  it("keeps last night's Isha when it falls after midnight (high-latitude summer)", () => {
    // Oslo in late June: the sun never reaches the Isha angle, so Isha lands near the
    // middle of the night — after local midnight. A pass run at 00:15 used to build
    // only today + tomorrow and so cancelled that night's Isha without re-arming it.
    const oslo: StoredLocation = {
      ...SET_LOCATION,
      latitude: 59.9139,
      longitude: 10.7522,
      timeZone: "Europe/Oslo",
      highLatitudeRule: "MiddleOfTheNight",
    };
    const justAfterMidnight = new Date("2026-06-20T22:15:00.000Z"); // 00:15 in Oslo (CEST)
    const reminders = buildReminders(basePrefs, oslo, justAfterMidnight);

    const lastNightIsha = reminders.find((item) => item.id === "prayer:isha:2026-06-20");
    expect(lastNightIsha).toBeDefined();
    expect(lastNightIsha?.fireAt.getTime()).toBeGreaterThan(justAfterMidnight.getTime());
    expect(lastNightIsha?.prayerDateKey).toBe("2026-06-20");
    // Day-keyed ids: yesterday's prayer day adds no duplicate of today's.
    const ids = reminders.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Nothing already past from yesterday's prayer day is armed.
    expect(
      reminders.every((item) => item.fireAt.getTime() > justAfterMidnight.getTime() - 60_000),
    ).toBe(true);
  });

  it("includes prayer, azan, and before-prayer slots for enabled toggles", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    const ids = reminders.map((item) => item.id.split(":")[0]);

    expect(ids).toContain("prayer");
    expect(ids).toContain("afterAzan");
    expect(ids).toContain("beforePrayer");
    expect(ids).toContain("afterPrayer");
    expect(reminders.some((item) => item.id.startsWith("prayer:tahajjud:"))).toBe(true);
  });

  it("deep-links each reminder to the collection it is about", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);

    // Every reminder carries a non-empty in-app route so a tap always lands somewhere useful.
    expect(reminders.every((item) => typeof item.route === "string" && item.route.length > 0)).toBe(
      true,
    );

    const routeFor = (prefix: string) =>
      reminders.find((item) => item.id.startsWith(prefix))?.route;

    expect(routeFor("prayer:")).toBe("/tracker");
    expect(routeFor("afterAzan:")).toBe("/zikr/after_azan");
    expect(routeFor("beforePrayer:")).toBe("/zikr/before_prayer");
    expect(routeFor("afterPrayer:fajr:")).toBe("/zikr/session/after_prayer?prayer=fajr");
    expect(routeFor("afterPrayer:dhuhr:")).toBe("/zikr/session/after_prayer?prayer=dhuhr");
  });

  it("carries the reminder route through to summary rows", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    const rows = summarizeReminders(reminders, "24");

    const azan = rows.find((row) => row.id.startsWith("afterAzan:"));
    expect(azan?.route).toBe("/zikr/after_azan");
  });

  it("does not schedule after-adhan reminders for Witr", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);

    expect(reminders.some((item) => item.id.startsWith("afterAzan:witr:"))).toBe(false);
    expect(reminders.some((item) => item.id.startsWith("afterAzan:fajr:"))).toBe(true);
    expect(reminders.some((item) => item.id.startsWith("prayer:witr:"))).toBe(true);
  });

  it("computes Fajr's fireAt from the prayer-times engine, not a static hint", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);

    // Take the first surviving Fajr reminder (past ones are pruned, so this may be
    // a later day in the 7-day window). Its id encodes the day it was built for.
    const fajr = reminders.find((item) => item.id.startsWith("prayer:fajr:"));
    expect(fajr).toBeDefined();

    const dayKey = (fajr as { id: string }).id.split(":")[2];
    // Reconstruct that day at noon exactly as pushPrayerReminders does, so the
    // expected Fajr is computed against the same calendar day.
    const day = new Date(`${dayKey}T00:00:00`);
    day.setHours(12, 0, 0, 0);

    // Compute the expected Fajr the same way the scheduler does, so a real change
    // in the prayer-times calculation would move this and fail the test.
    const expected = computePrayerTimes(
      { latitude: DEFAULT_LOCATION.latitude, longitude: DEFAULT_LOCATION.longitude },
      day,
      DEFAULT_LOCATION.method,
      DEFAULT_LOCATION.madhab,
    ).fajr;

    const deltaMs = Math.abs((fajr as { fireAt: Date }).fireAt.getTime() - expected.getTime());
    expect(deltaMs).toBeLessThanOrEqual(60_000);
    expect(fajr?.prayerId).toBe("fajr");
    expect(fajr?.prayerDateKey).toBe(dayKey);
  });

  it("summarizeReminders collapses multi-day prayer slots to one row per template", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    const rows = summarizeReminders(reminders, "12");

    const keys = rows.map((row) => `${row.title}\0${row.body}`);
    expect(new Set(keys).size).toBe(keys.length);

    const tahajjud = rows.filter((row) => row.title.toLowerCase().includes("tahajjud"));
    expect(tahajjud).toHaveLength(1);
    expect(tahajjud[0]?.fireAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("drops reminders that have already passed relative to now", () => {
    const future = new Date(FIXED_NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
    const reminders = buildReminders(basePrefs, SET_LOCATION, future);

    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders.every((r) => r.fireAt.getTime() > future.getTime() - 60_000)).toBe(true);
  });

  it("attaches the Adhan sound only to obligatory prayers when the option is on", () => {
    const withAdhan: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, playAdhanOnPrayer: true },
    };
    const reminders = buildReminders(withAdhan, SET_LOCATION);

    const fard = reminders.find((r) => r.id.startsWith("prayer:fajr:"));
    expect(fard?.sound).toBe("adhan_default.wav");
    expect(fard?.channelId).toBe("prayerAdhan");
    expect(fard?.androidChannelId).toBe("adhan-default");

    // Sunnah/witr and the surrounding zikr nudges stay silent.
    const witr = reminders.find((r) => r.id.startsWith("prayer:witr:"));
    expect(witr?.sound).toBeUndefined();
    expect(reminders.filter((r) => r.id.startsWith("afterAzan:")).every((r) => !r.sound)).toBe(
      true,
    );
  });

  it.each(ADHAN_STYLES.map((style) => style.id))(
    "uses Adhan style %p's registered sound and channel (B2)",
    (styleId) => {
      const prefs: UserPreferences = {
        ...basePrefs,
        adhanStyleId: styleId,
        notificationPrefs: { ...basePrefs.notificationPrefs, playAdhanOnPrayer: true },
      };
      const fard = buildReminders(prefs, SET_LOCATION).filter((r) => r.prayerId);
      expect(fard.length).toBeGreaterThan(0);
      for (const reminder of fard) {
        expect(reminder.sound).toBe(ADHAN_NOTIFICATION_SOUNDS[styleId]?.sound);
        expect(reminder.androidChannelId).toBe(`adhan-${styleId}`);
      }
    },
  );

  it("falls back to the default style's sound and channel for an unknown style", () => {
    const prefs: UserPreferences = {
      ...basePrefs,
      adhanStyleId: "removed-style",
      notificationPrefs: { ...basePrefs.notificationPrefs, playAdhanOnPrayer: true },
    };
    const fard = buildReminders(prefs, SET_LOCATION).find((r) => r.prayerId);
    expect(fard?.sound).toBe("adhan_default.wav");
    expect(fard?.androidChannelId).toBe("adhan-default");
  });

  it("keeps obligatory prayers silent when the Adhan option is off", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    const fard = reminders.find((r) => r.id.startsWith("prayer:fajr:"));
    expect(fard?.sound).toBeUndefined();
    expect(fard?.channelId).toBe("prayer");
    expect(fard?.androidChannelId).toBeUndefined();
  });

  it("shifts the main prayer reminder by the per-prayer offset (NF-1.7)", () => {
    const withOffset: UserPreferences = {
      ...basePrefs,
      prayerReminderOffsets: { fajr: -15 },
    };
    const base = buildReminders(basePrefs, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:fajr:"),
    );
    const shifted = buildReminders(withOffset, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:fajr:"),
    );
    expect(base && shifted).toBeTruthy();
    if (base && shifted) {
      // Same day's Fajr reminder, moved 15 minutes earlier.
      expect(base.fireAt.getTime() - shifted.fireAt.getTime()).toBe(15 * 60_000);
    }
    // The before-prayer nudge stays anchored to the true prayer time (10 min before it).
    const before = buildReminders(withOffset, SET_LOCATION).find((r) =>
      r.id.startsWith("beforePrayer:fajr:"),
    );
    expect(before).toBeDefined();
  });

  it("supports offsets up to ±120 minutes and clamps out-of-range values", () => {
    const late: UserPreferences = {
      ...basePrefs,
      prayerReminderOffsets: { maghrib: 120 },
    };
    const early: UserPreferences = {
      ...basePrefs,
      prayerReminderOffsets: { isha: -120 },
    };
    const clamped: UserPreferences = {
      ...basePrefs,
      prayerReminderOffsets: { dhuhr: 999 },
    };

    const baseMaghrib = buildReminders(basePrefs, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:maghrib:"),
    );
    const lateMaghrib = buildReminders(late, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:maghrib:"),
    );
    expect(baseMaghrib && lateMaghrib).toBeTruthy();
    if (baseMaghrib && lateMaghrib) {
      expect(lateMaghrib.fireAt.getTime() - baseMaghrib.fireAt.getTime()).toBe(120 * 60_000);
    }

    const baseIsha = buildReminders(basePrefs, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:isha:"),
    );
    const earlyIsha = buildReminders(early, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:isha:"),
    );
    expect(baseIsha && earlyIsha).toBeTruthy();
    if (baseIsha && earlyIsha) {
      expect(baseIsha.fireAt.getTime() - earlyIsha.fireAt.getTime()).toBe(120 * 60_000);
    }

    const baseDhuhr = buildReminders(basePrefs, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:dhuhr:"),
    );
    const clampedDhuhr = buildReminders(clamped, SET_LOCATION).find((r) =>
      r.id.startsWith("prayer:dhuhr:"),
    );
    const maxDhuhr = buildReminders(
      { ...basePrefs, prayerReminderOffsets: { dhuhr: 120 } },
      SET_LOCATION,
    ).find((r) => r.id.startsWith("prayer:dhuhr:"));
    expect(baseDhuhr && clampedDhuhr && maxDhuhr).toBeTruthy();
    if (baseDhuhr && clampedDhuhr && maxDhuhr) {
      expect(clampedDhuhr.fireAt.getTime()).toBe(maxDhuhr.fireAt.getTime());
    }
  });

  it("emits daily-content and Friday reminders only when opted in", () => {
    const off = buildReminders(basePrefs, SET_LOCATION);
    expect(off.some((r) => r.id === "dailyContent" || r.id.startsWith("dailyContent:"))).toBe(
      false,
    );
    expect(off.some((r) => r.id.startsWith("friday:"))).toBe(false);
    expect(off.some((r) => r.id.startsWith("fridayAcceptance:"))).toBe(false);

    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, dailyContent: true, friday: true },
    };
    const reminders = buildReminders(on, SET_LOCATION);
    const daily = reminders.find((r) => r.id === "dailyContent");
    expect(daily).toBeDefined();
    expect(daily?.repeat).toBe("daily");
    const friday = reminders.find((r) => r.id.startsWith("friday:"));
    expect(friday).toBeDefined();
    // Deep-links to Surah Al-Kahf, and the next Friday reminder is a Friday.
    expect(friday?.route).toBe("/quran/18");
    expect(reminders.filter((x) => x.id.startsWith("friday:"))).toHaveLength(1);
    for (const r of reminders.filter((x) => x.id.startsWith("friday:"))) {
      expect(new Date(`${r.id.split(":")[1]}T00:00:00`).getDay()).toBe(5);
    }

    const acceptance = reminders.filter((r) => r.id.startsWith("fridayAcceptance:"));
    expect(acceptance.length).toBeGreaterThanOrEqual(1);
    expect(acceptance.every((r) => r.route === "/friday/hour-of-acceptance")).toBe(true);
    expect(acceptance.some((r) => r.id.startsWith("fridayAcceptance:asr:"))).toBe(true);
    expect(acceptance.some((r) => r.id.startsWith("fridayAcceptance:mid:"))).toBe(true);
    for (const r of acceptance) {
      const dayKey = r.id.split(":")[2];
      expect(new Date(`${dayKey}T00:00:00`).getDay()).toBe(5);
    }
  });

  it("emits White Days fasting reminders only when opted in", () => {
    const off = buildReminders(basePrefs, SET_LOCATION);
    expect(off.some((r) => r.id.startsWith("whiteDays:"))).toBe(false);

    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, whiteDays: true },
    };
    // Fixed morning before Safar 1448 White Days (2026-07-27..29).
    const beforeWhiteDays = new Date("2026-07-20T06:00:00.000Z");
    const reminders = buildReminders(on, SET_LOCATION, beforeWhiteDays);
    const whiteDays = reminders.filter((r) => r.id.startsWith("whiteDays:"));
    expect(whiteDays.length).toBe(3);
    expect(whiteDays.every((r) => r.route === "/tracker?focus=white-days")).toBe(true);
    expect(whiteDays.map((r) => r.id)).toEqual([
      "whiteDays:2026-07-27",
      "whiteDays:2026-07-28",
      "whiteDays:2026-07-29",
    ]);
  });

  it("pauses the White Days fast nudge during an excused period (M2)", () => {
    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, whiteDays: true },
    };
    const beforeWhiteDays = new Date("2026-07-20T06:00:00.000Z");
    for (const reason of ["hayd", "sick", "travel"] as const) {
      const reminders = buildReminders(
        { ...on, activeExcusedReason: reason },
        SET_LOCATION,
        beforeWhiteDays,
      );
      expect(reminders.some((r) => r.id.startsWith("whiteDays:"))).toBe(false);
    }
  });

  it("keys White Days to the city's own day when it is west of the device (M1)", () => {
    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, whiteDays: true },
    };
    // Pago Pago (UTC−11) is west of practically every device/CI zone.
    const west: StoredLocation = {
      ...SET_LOCATION,
      latitude: -14.27,
      longitude: -170.7,
      timeZone: "Pacific/Pago_Pago",
      source: "manual",
    };
    const reminders = buildReminders(on, west, new Date("2026-07-20T18:00:00.000Z"));
    expect(reminders.filter((r) => r.id.startsWith("whiteDays:")).map((r) => r.id)).toEqual([
      "whiteDays:2026-07-27",
      "whiteDays:2026-07-28",
      "whiteDays:2026-07-29",
    ]);
  });

  it("skips hour-of-acceptance reminders on the default Makkah location", () => {
    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, friday: true },
    };
    const reminders = buildReminders(on, DEFAULT_LOCATION);
    expect(reminders.some((r) => r.id.startsWith("friday:"))).toBe(true);
    expect(reminders.some((r) => r.id.startsWith("fridayAcceptance:"))).toBe(false);
  });

  it("anchors Friday acceptance nudges to Asr and the Asr→Maghrib midpoint", () => {
    const on: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, friday: true },
    };
    // Fixed Friday morning so both Asr and mid are still upcoming that day.
    const fridayMorning = new Date("2026-07-03T06:00:00.000Z");
    const reminders = buildReminders(on, SET_LOCATION, fridayMorning);
    const asrNudge = reminders.find((r) => r.id.startsWith("fridayAcceptance:asr:"));
    const midNudge = reminders.find((r) => r.id.startsWith("fridayAcceptance:mid:"));
    expect(asrNudge && midNudge).toBeTruthy();
    if (!asrNudge || !midNudge) return;

    const day = new Date("2026-07-03T12:00:00.000Z");
    const times = computePrayerTimes(
      { latitude: SET_LOCATION.latitude, longitude: SET_LOCATION.longitude },
      day,
      SET_LOCATION.method,
      SET_LOCATION.madhab,
    );
    expect(asrNudge.fireAt.getTime()).toBe(times.asr.getTime());
    expect(midNudge.fireAt.getTime()).toBe(
      times.asr.getTime() + (times.maghrib.getTime() - times.asr.getTime()) / 2,
    );
    expect(midNudge.fireAt.getTime()).toBeGreaterThan(asrNudge.fireAt.getTime());
    expect(midNudge.fireAt.getTime()).toBeLessThan(times.maghrib.getTime());
  });

  it("stays within the iOS pending-notification budget", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    expect(reminders.length).toBeLessThanOrEqual(MAX_PENDING_REMINDERS);

    // Worst case: every nudge on — still capped.
    const allOn: UserPreferences = {
      ...basePrefs,
      notificationPrefs: {
        ...basePrefs.notificationPrefs,
        masterEnabled: true,
        prayer: true,
        sunnahPrayer: true,
        beforePrayer: true,
        afterPrayer: true,
        afterAzan: true,
        morningZikr: true,
        eveningZikr: true,
        beforeSleep: true,
        qaza: true,
        dailyContent: true,
        friday: true,
        playAdhanOnPrayer: true,
      },
    };
    expect(buildReminders(allOn, SET_LOCATION).length).toBeLessThanOrEqual(MAX_PENDING_REMINDERS);
  });

  it("uses a single DAILY slot for fixed-clock Zikr reminders", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION);
    const morning = reminders.filter(
      (r) => r.id === "morningZikr" || r.id.startsWith("morningZikr:"),
    );
    expect(morning).toHaveLength(1);
    expect(morning[0]?.repeat).toBe("daily");
  });

  it("skips the Qaza reminder when there is no outstanding Salah or fasting debt", () => {
    const prefs: UserPreferences = {
      ...basePrefs,
      notificationPrefs: { ...basePrefs.notificationPrefs, qaza: true },
    };
    const withoutDebt = buildReminders(prefs, SET_LOCATION, FIXED_NOW, { hasQazaDebt: false });
    expect(withoutDebt.some((r) => r.id === "qaza" || r.id.startsWith("qaza:"))).toBe(false);

    const withDebt = buildReminders(prefs, SET_LOCATION, FIXED_NOW, { hasQazaDebt: true });
    const qaza = withDebt.find((r) => r.id === "qaza");
    expect(qaza).toBeDefined();
    expect(qaza?.repeat).toBe("daily");
    expect(qaza?.route).toBe("/qaza");
  });
});

describe("extended fard horizon (7 days of fard + Adhan)", () => {
  const FARD = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;
  /** Fard + Witr / sunnah + after-Adhan nudges: well inside the budget for 2 days. */
  const leanPrefs: UserPreferences = {
    ...basePrefs,
    notificationPrefs: {
      ...basePrefs.notificationPrefs,
      beforePrayer: false,
      afterPrayer: false,
      morningZikr: false,
      eveningZikr: false,
      beforeSleep: false,
    },
  };
  /** `YYYY-MM-DD` keys of the calendar days `0 … count - 1` after `start` (local). */
  const dayKeys = (start: string, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const [y, m, d] = start.split("-").map(Number) as [number, number, number];
      const day = new Date(y, m - 1, d + i);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    });
  const keyOf = (id: string) => id.split(":")[2] ?? "";

  // Makkah wall clock at FIXED_NOW (09:00Z) is 12:00 on 2026-07-03.
  const MAKKAH: StoredLocation = { ...SET_LOCATION, timeZone: "Asia/Riyadh" };
  const days = dayKeys("2026-07-03", FARD_SCHEDULE_DAYS_AHEAD);
  const lateDays = days.slice(SCHEDULE_DAYS_AHEAD);

  it("arms every fard on each of the next 7 prayer days", () => {
    const ids = new Set(buildReminders(leanPrefs, MAKKAH, FIXED_NOW).map((r) => r.id));
    // Today's Fajr and Dhuhr have passed by noon; every later one is armed.
    for (const day of days) {
      for (const slot of FARD) {
        const id = `prayer:${slot}:${day}`;
        if (day === days[0] && (slot === "fajr" || slot === "dhuhr")) continue;
        expect(ids).toContain(id);
      }
    }
    expect([...ids].some((id) => id.endsWith(`:${dayKeys(days[0] ?? "", 8)[7]}`))).toBe(false);
  });

  it("keeps Witr, sunnah alerts and zikr nudges to the 2-day window", () => {
    const reminders = buildReminders(leanPrefs, MAKKAH, FIXED_NOW);
    const late = reminders.filter((r) => lateDays.includes(keyOf(r.id)));
    expect(late.length).toBeGreaterThan(0);
    for (const r of late) {
      expect(r.id).toMatch(/^prayer:(fajr|dhuhr|asr|maghrib|isha):/);
      expect(r.prayerId).toBe(r.id.split(":")[1]);
      expect(r.prayerDateKey).toBe(keyOf(r.id));
    }
    // The 2-day window still carries them.
    expect(reminders.some((r) => r.id === `prayer:witr:${days[1]}`)).toBe(true);
    expect(reminders.some((r) => r.id === `afterAzan:maghrib:${days[1]}`)).toBe(true);
  });

  it("computes each later day's times for that day, with its offset and Adhan style", () => {
    const prefs: UserPreferences = {
      ...leanPrefs,
      adhanStyleId: ADHAN_STYLES[1]?.id ?? ADHAN_STYLES[0]?.id,
      prayerReminderOffsets: { asr: 15 },
      notificationPrefs: { ...leanPrefs.notificationPrefs, playAdhanOnPrayer: true },
    };
    const reminders = buildReminders(prefs, MAKKAH, FIXED_NOW);
    const day = lateDays.at(-1) ?? "";
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    const times = computeLocationPrayerTimes(MAKKAH, new Date(y, m - 1, d));

    const fajr = reminders.find((r) => r.id === `prayer:fajr:${day}`);
    expect(fajr?.fireAt.getTime()).toBe(times.fajr.getTime());
    const asr = reminders.find((r) => r.id === `prayer:asr:${day}`);
    expect(asr?.fireAt.getTime()).toBe(times.asr.getTime() + 15 * 60_000);
    expect(fajr).toMatchObject({ channelId: "prayerAdhan", sound: expect.any(String) });
    expect(fajr?.androidChannelId).toMatch(/^adhan-/);
  });

  it("honours a per-prayer toggle on every later day", () => {
    const reminders = buildReminders(
      { ...leanPrefs, prayerAlerts: { asr: false } },
      MAKKAH,
      FIXED_NOW,
    );
    expect(reminders.some((r) => r.id.startsWith("prayer:asr:"))).toBe(false);
    expect(reminders.some((r) => r.id === `prayer:maghrib:${lateDays.at(-1)}`)).toBe(true);
  });

  it("is idempotent: the same instant builds the same day-keyed ids", () => {
    const ids = (r: ReturnType<typeof buildReminders>) => r.map((x) => x.id).sort();
    expect(ids(buildReminders(leanPrefs, MAKKAH, FIXED_NOW))).toEqual(
      ids(buildReminders(leanPrefs, MAKKAH, FIXED_NOW)),
    );
    const all = buildReminders(leanPrefs, MAKKAH, FIXED_NOW).map((r) => r.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("never exceeds the budget, and the later days only take slots left free", () => {
    // Every toggle on: the 2-day window alone takes most of the budget.
    const reminders = buildReminders(basePrefs, MAKKAH, FIXED_NOW);
    expect(reminders.length).toBeLessThanOrEqual(MAX_PENDING_REMINDERS);
    const late = reminders.filter((r) => lateDays.includes(keyOf(r.id)));
    const near = reminders.filter((r) => !lateDays.includes(keyOf(r.id)));
    // Nothing in the window was trimmed for them: tier-3 nudges for tomorrow survive.
    expect(near.some((r) => r.id === `afterPrayer:isha:${days[1]}`)).toBe(true);
    expect(near.some((r) => r.id === "morningZikr")).toBe(true);
    // The later days fill exactly the free slots, nearest day first.
    const candidates = FARD.length * lateDays.length;
    expect(late.length).toBe(Math.min(candidates, MAX_PENDING_REMINDERS - near.length));
    const lateKeys = late.map((r) => keyOf(r.id));
    expect(lateKeys).toEqual([...lateKeys].sort());
  });

  it("tracks DST: each day's Dhuhr stays at solar noon across the clock change", () => {
    // Europe/London springs forward on 2026-03-29 (GMT → BST).
    const LONDON: StoredLocation = {
      ...SET_LOCATION,
      latitude: 51.5072,
      longitude: -0.1276,
      timeZone: "Europe/London",
    };
    const now = new Date("2026-03-26T06:00:00.000Z");
    const week = dayKeys("2026-03-26", FARD_SCHEDULE_DAYS_AHEAD);
    const reminders = buildReminders(leanPrefs, LONDON, now);
    const dhuhr = week.map((day) => reminders.find((r) => r.id === `prayer:dhuhr:${day}`));
    expect(dhuhr.every(Boolean)).toBe(true);

    const londonHour = (at: Date) =>
      Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/London",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(at),
      );
    const hours = dhuhr.map((r) => londonHour(r?.fireAt ?? new Date(Number.NaN)));
    // 12:xx GMT before the change, 13:xx BST from the 29th.
    expect(hours).toEqual(week.map((day) => (day >= "2026-03-29" ? 13 : 12)));
    // In absolute time, consecutive Dhuhrs stay ~24h apart (no hour jump).
    for (let i = 1; i < dhuhr.length; i += 1) {
      const gap = (dhuhr[i]?.fireAt.getTime() ?? 0) - (dhuhr[i - 1]?.fireAt.getTime() ?? 0);
      expect(Math.abs(gap - 24 * 60 * 60_000)).toBeLessThan(2 * 60_000);
    }
  });
});

describe("fillSpareBudget", () => {
  const at = (h: number) => new Date(`2026-07-03T${String(h).padStart(2, "0")}:00:00.000Z`);

  it("adds the soonest extras into the free slots only", () => {
    const kept = [buildReminder({ id: "a" }), buildReminder({ id: "b" })];
    const extra = [
      buildReminder({ id: "late", fireAt: at(9) }),
      buildReminder({ id: "soon", fireAt: at(1) }),
      buildReminder({ id: "mid", fireAt: at(5) }),
    ];
    expect(fillSpareBudget(kept, extra, 4).map((r) => r.id)).toEqual(["a", "b", "soon", "mid"]);
  });

  it("keeps tier 1 first when the window is over budget, leaving no room for extras", () => {
    const window = [
      buildReminder({ id: "nudge", priority: 375, fireAt: at(1) }),
      buildReminder({ id: "fard-a", priority: 110, fireAt: at(5) }),
      buildReminder({ id: "fard-b", priority: 110, fireAt: at(9) }),
    ];
    const kept = trimRemindersToBudget(window, 2);
    expect(kept.map((r) => r.id)).toEqual(["fard-a", "fard-b"]);
    const extra = [buildReminder({ id: "day-5-fard", priority: 110, fireAt: at(2) })];
    expect(fillSpareBudget(kept, extra, 2).map((r) => r.id)).toEqual(["fard-a", "fard-b"]);
  });

  it("adds nothing once the budget is used up", () => {
    const kept = [buildReminder({ id: "a" }), buildReminder({ id: "b" })];
    expect(fillSpareBudget(kept, [buildReminder({ id: "x" })], 2)).toBe(kept);
  });
});

describe("hasOutstandingQazaDebt", () => {
  it("is false when Salah and fasting remaining are both zero", () => {
    expect(hasOutstandingQazaDebt([{ remaining: 0 }, { remaining: 0 }], { remaining: 0 })).toBe(
      false,
    );
  });

  it("is true when any Salah remaining is positive", () => {
    expect(hasOutstandingQazaDebt([{ remaining: 0 }, { remaining: 2 }], { remaining: 0 })).toBe(
      true,
    );
  });

  it("is true when fasting remaining is positive", () => {
    expect(hasOutstandingQazaDebt([{ remaining: 0 }], { remaining: 1 })).toBe(true);
  });
});

describe("isQazaReminderId", () => {
  it("matches the daily Qaza reminder ids", () => {
    expect(isQazaReminderId("qaza")).toBe(true);
    expect(isQazaReminderId("qaza:2026-07-06")).toBe(true);
    expect(isQazaReminderId("morningZikr")).toBe(false);
    expect(isQazaReminderId("prayer:fajr:2026-07-06")).toBe(false);
  });
});

describe("Qur'an revision reminder (§10)", () => {
  const today = "2026-07-03";
  const tomorrow = "2026-07-04";

  it("is absent when the pref is off", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION, new Date(), {
      revisionReminderEnabled: false,
      revisionDueByDay: { [today]: 3, [tomorrow]: 3 },
    });
    expect(reminders.some((r) => r.id.startsWith("quran-revision:"))).toBe(false);
  });

  it("is a dated row per day with ayahs due, routed to the revision queue", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION, new Date(), {
      revisionReminderEnabled: true,
      revisionDueByDay: { [today]: 0, [tomorrow]: 2 },
    });
    const rows = reminders.filter((r) => r.id.startsWith("quran-revision:"));
    expect(rows.map((r) => r.id)).toEqual([`quran-revision:${tomorrow}`]);
    expect(rows[0]).toMatchObject({ repeat: "date", route: "/quran/revision", channelId: "zikr" });
    // Never names the ayah — only a count.
    expect(rows[0].body).not.toMatch(/\d+:\d+/);
  });

  it("NF-3.15: mentions a due tajweed sound in the same row (no extra notification)", () => {
    const reminders = buildReminders(basePrefs, SET_LOCATION, new Date(), {
      revisionReminderEnabled: true,
      revisionDueByDay: { [today]: 0, [tomorrow]: 2 },
      revisionTajweedDueByDay: { [today]: true, [tomorrow]: true },
    });
    const rows = reminders.filter((r) => r.id.startsWith("quran-revision:"));
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe("2 ayahs to revise today, and a tajweed sound to practice");
  });

  it("NF-3.15: drops the tajweed line during an excused period", () => {
    const reminders = buildReminders(
      { ...basePrefs, activeExcusedReason: "travel" },
      SET_LOCATION,
      new Date(),
      {
        revisionReminderEnabled: true,
        revisionDueByDay: { [today]: 0, [tomorrow]: 2 },
        revisionTajweedDueByDay: { [tomorrow]: true },
      },
    );
    const row = reminders.find((r) => r.id === `quran-revision:${tomorrow}`);
    expect(row?.body).toBe("2 ayahs to revise today");
  });

  it("is dropped before any Salah reminder when the budget is full", () => {
    const due: Record<string, number> = { [today]: 5, [tomorrow]: 5 };
    const reminders = buildReminders(basePrefs, SET_LOCATION, new Date(), {
      revisionReminderEnabled: true,
      revisionDueByDay: due,
    });
    const hasRevision = reminders.some((r) => r.id.startsWith("quran-revision:"));
    // Fard days past the full window only take spare slots, so they never cost the
    // revision nudge its place: with any of them armed, the revision nudge is too.
    const hasExtendedFard = reminders.some(
      (r) => r.id.startsWith("prayer:") && (r.prayerDateKey ?? "") > tomorrow,
    );
    if (hasExtendedFard) expect(hasRevision).toBe(true);
    if (!hasRevision) expect(reminders.length).toBe(MAX_PENDING_REMINDERS);
    expect(reminders.length).toBeLessThanOrEqual(MAX_PENDING_REMINDERS);
  });
});

describe("trimRemindersToBudget", () => {
  const at = (h: number) => new Date(`2026-07-03T${String(h).padStart(2, "0")}:00:00.000Z`);

  it("returns the list unchanged when within budget", () => {
    const reminders = [buildReminder()];
    expect(trimRemindersToBudget(reminders, 2)).toBe(reminders);
  });

  it("keeps the highest-priority reminders, earliest first on ties, sorted by time", () => {
    const reminders = [
      buildReminder({ id: "late-low", priority: 3, fireAt: at(1) }),
      buildReminder({ id: "fard-b", priority: 1, fireAt: at(9) }),
      buildReminder({ id: "fard-a", priority: 1, fireAt: at(5) }),
    ];
    expect(trimRemindersToBudget(reminders, 2).map((r) => r.id)).toEqual(["fard-a", "fard-b"]);
  });
});

describe("opt-in reflection and family-ties reminders", () => {
  const withNotif = (patch: Partial<UserPreferences["notificationPrefs"]>): UserPreferences => ({
    ...basePrefs,
    notificationPrefs: { ...basePrefs.notificationPrefs, ...patch },
  });
  const MUHASABAH = { time: "21:00" as const, reviewedDates: [] };
  const FAMILY_TIES = {
    dueDates: ["2026-07-01"],
    parentNudgeDates: [],
    // The day after FIXED_NOW (a Friday).
    digestWeekday: 6,
    digestTime: "14:00",
  };
  const idsWith = (reminders: BuiltReminder[], prefix: string) =>
    reminders.filter((reminder) => reminder.id.startsWith(prefix));

  it("arms the nightly muhasabah only when it is on and its inputs are known", () => {
    const on = withNotif({ muhasabah: true });

    expect(
      idsWith(buildReminders(on, SET_LOCATION, FIXED_NOW, { muhasabah: MUHASABAH }), "muhasabah:"),
    ).not.toHaveLength(0);
    expect(idsWith(buildReminders(on, SET_LOCATION, FIXED_NOW), "muhasabah:")).toEqual([]);
    expect(
      idsWith(
        buildReminders(withNotif({ muhasabah: false }), SET_LOCATION, FIXED_NOW, {
          muhasabah: MUHASABAH,
        }),
        "muhasabah:",
      ),
    ).toEqual([]);
  });

  it("arms the family-ties digest unless it was turned off", () => {
    expect(
      idsWith(
        buildReminders(basePrefs, SET_LOCATION, FIXED_NOW, { familyTies: FAMILY_TIES }),
        "familyTies:",
      ),
    ).toEqual([expect.objectContaining({ route: expect.any(String) })]);
    expect(
      idsWith(
        buildReminders(withNotif({ familyTies: false }), SET_LOCATION, FIXED_NOW, {
          familyTies: FAMILY_TIES,
        }),
        "familyTies:",
      ),
    ).toEqual([]);
  });

  it("reminds before sleep at 22:30 when no bedtime is set", () => {
    const { bedtime: _bedtime, ...noBedtime } = basePrefs;
    const beforeSleepAt = (prefs: UserPreferences) =>
      buildReminders(prefs, SET_LOCATION, FIXED_NOW).find((r) => r.id === "beforeSleep")?.fireAt;

    expect(beforeSleepAt(noBedtime)).toEqual(beforeSleepAt({ ...basePrefs, bedtime: "22:30" }));
    expect(beforeSleepAt(noBedtime)).not.toEqual(beforeSleepAt({ ...basePrefs, bedtime: "21:00" }));
  });
});

describe("summarizeReminders", () => {
  it("formats times on the 24-hour clock by default and skips reminders already due", () => {
    const now = new Date("2026-07-03T12:00:00.000Z");
    const rows = summarizeReminders(
      [
        buildReminder({ id: "past", title: "Past", fireAt: new Date("2026-07-03T11:00:00.000Z") }),
        buildReminder({ id: "next", title: "Next", fireAt: new Date("2026-07-03T15:05:00.000Z") }),
      ],
      undefined,
      now,
      "UTC",
    );

    expect(rows).toEqual([expect.objectContaining({ id: "next", time: "15:05" })]);
  });
});
