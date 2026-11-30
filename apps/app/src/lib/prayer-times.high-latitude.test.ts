import { DEFAULT_NOTIFICATION_PREFERENCES } from "@munib-tracker/shared/constants";
import type { UserPreferences } from "@munib-tracker/shared/types";

import { buildWidgetSnapshot } from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import { buildLiveActivityPushSchedule } from "@/lib/live-activity/schedule";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { pushPrayerReminders } from "@/lib/notifications/prayer-reminders";
import {
  computePrayerTimes,
  currentPrayer,
  formatPrayerTime,
  hasValidPrayerTimes,
  isValidPrayerTime,
  nextPrayer,
  PRAYER_TIME_UNAVAILABLE,
  prayerReminderTime,
} from "@/lib/prayer-times";
import { getRamadanInfo } from "@/lib/ramadan";

/**
 * Midnight sun: at Tromsø (69.65°N) in June the sun never sets, so `adhan`
 * returns Invalid Date for Fajr, sunrise, Maghrib and Isha even with the
 * high-latitude rule (the rules redistribute the night; there is none). Every
 * consumer must treat those as "no time available": never "Invalid Date", never
 * NaN, never a substituted time. Makkah is the normal-latitude control.
 */

const TROMSO: StoredLocation = {
  ...DEFAULT_LOCATION,
  latitude: 69.6496,
  longitude: 18.956,
  label: "Tromsø, Norway",
  city: "Tromsø",
  country: "Norway",
  timeZone: "Europe/Oslo",
  source: "device",
  updatedAt: "2026-06-01T00:00:00.000Z",
  // No polar estimate ("unavailable"): estimates are covered in polar-times.test.ts.
  polarMethod: "unavailable",
};

const MAKKAH: StoredLocation = {
  ...DEFAULT_LOCATION,
  timeZone: "Asia/Riyadh",
  source: "device",
  updatedAt: "2026-06-01T00:00:00.000Z",
};

/** 20:00 in Tromsø (after Asr; Maghrib never comes). */
const JUNE_EVENING = new Date("2026-06-21T18:00:00.000Z");
/** 08:00 in Tromsø (before Dhuhr). */
const JUNE_MORNING = new Date("2026-06-21T06:00:00.000Z");

const coordsOf = (location: StoredLocation) => ({
  latitude: location.latitude,
  longitude: location.longitude,
});

const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  options ? fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name] ?? "")) : fallback;

function snapshotFor(location: StoredLocation, now: Date) {
  return buildWidgetSnapshot({
    location,
    locationDenied: false,
    locale: "en",
    translationLocale: "en",
    calendar: "hijri",
    timeFormat: "24",
    theme: { isDark: false, primaryColor: "#059669", followsSystem: true },
    salahCompleted: 2,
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
    now,
    t,
  });
}

/** Every number reachable in `value`, with its path. */
function numbersIn(value: unknown, path = "$"): [string, number][] {
  if (typeof value === "number") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, i) => numbersIn(item, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => numbersIn(item, `${path}.${key}`));
  }
  return [];
}

function expectNoInvalidTimes(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(/Invalid Date|NaN/);
  for (const [path, n] of numbersIn(value)) {
    expect({ path, finite: Number.isFinite(n) }).toEqual({ path, finite: true });
  }
}

describe("fixture sanity", () => {
  it("adhan really has no Maghrib/Isha/Fajr at 69.65°N in June, and full times in Makkah", () => {
    const times = computePrayerTimes(coordsOf(TROMSO), JUNE_EVENING, TROMSO.method, TROMSO.madhab);
    expect(hasValidPrayerTimes(times)).toBe(false);
    expect(Number.isNaN(times.maghrib.getTime())).toBe(true);
    expect(Number.isNaN(times.isha.getTime())).toBe(true);
    expect(Number.isNaN(times.fajr.getTime())).toBe(true);
    expect(isValidPrayerTime(times.dhuhr)).toBe(true);
    expect(isValidPrayerTime(times.asr)).toBe(true);

    const control = computePrayerTimes(coordsOf(MAKKAH), JUNE_EVENING);
    expect(hasValidPrayerTimes(control)).toBe(true);
  });
});

describe("canonical prayer-time helpers at 69.65°N in June", () => {
  it("formats a missing time as the unavailable placeholder, never 'Invalid Date'", () => {
    expect(formatPrayerTime(new Date(Number.NaN), "24", "Europe/Oslo")).toBe(
      PRAYER_TIME_UNAVAILABLE,
    );
    expect(formatPrayerTime(null, "12")).toBe(PRAYER_TIME_UNAVAILABLE);
  });

  it("nextPrayer skips the missing Maghrib/Isha/Fajr and lands on a real instant", () => {
    const evening = nextPrayer(
      coordsOf(TROMSO),
      JUNE_EVENING,
      TROMSO.method,
      TROMSO.madhab,
      TROMSO.timeZone,
    );
    expect(isValidPrayerTime(evening.date)).toBe(true);
    expect(evening.date.getTime()).toBeGreaterThan(JUNE_EVENING.getTime());
    expect(evening.id).toBe("dhuhr");
    expect(Number.isFinite(evening.minutesUntil)).toBe(true);

    const morning = nextPrayer(
      coordsOf(TROMSO),
      JUNE_MORNING,
      TROMSO.method,
      TROMSO.madhab,
      TROMSO.timeZone,
    );
    expect(morning.id).toBe("dhuhr");
    expect(morning.date.getTime()).toBeGreaterThan(JUNE_MORNING.getTime());
    // Today's Dhuhr: within the next 6 hours, not tomorrow's.
    expect(morning.minutesUntil).toBeLessThan(6 * 60);
  });

  it("currentPrayer returns a real instant (Asr in the evening, never a missing Isha)", () => {
    const evening = currentPrayer(
      coordsOf(TROMSO),
      JUNE_EVENING,
      TROMSO.method,
      TROMSO.madhab,
      TROMSO.timeZone,
    );
    expect(evening.id).toBe("asr");
    expect(isValidPrayerTime(evening.date)).toBe(true);

    const morning = currentPrayer(
      coordsOf(TROMSO),
      JUNE_MORNING,
      TROMSO.method,
      TROMSO.madhab,
      TROMSO.timeZone,
    );
    expect(isValidPrayerTime(morning.date)).toBe(true);
    expect(morning.date.getTime()).toBeLessThanOrEqual(JUNE_MORNING.getTime());
  });

  it("prayerReminderTime reports no time (null) for a missing marker, never a substitute", () => {
    const times = computePrayerTimes(coordsOf(TROMSO), JUNE_EVENING, TROMSO.method, TROMSO.madhab);
    const tomorrowFajr = new Date(Number.NaN);
    const yesterdayMaghrib = new Date(Number.NaN);
    for (const id of ["fajr", "maghrib", "isha", "witr", "tahajjud", "ishraq", "duha"] as const) {
      expect(
        prayerReminderTime(id, times, tomorrowFajr, yesterdayMaghrib, JUNE_EVENING),
      ).toBeNull();
    }
    expect(
      prayerReminderTime("dhuhr", times, tomorrowFajr, yesterdayMaghrib, JUNE_EVENING),
    ).toEqual(times.dhuhr);
  });

  it("control: Makkah keeps every marker", () => {
    const next = nextPrayer(
      coordsOf(MAKKAH),
      JUNE_EVENING,
      MAKKAH.method,
      MAKKAH.madhab,
      "Asia/Riyadh",
    );
    expect(isValidPrayerTime(next.date)).toBe(true);
    const times = computePrayerTimes(coordsOf(MAKKAH), JUNE_EVENING);
    expect(formatPrayerTime(times.maghrib, "24", "Asia/Riyadh")).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe("widget / watch snapshot at 69.65°N in June", () => {
  it("never ships 'Invalid Date' or NaN", () => {
    expectNoInvalidTimes(snapshotFor(TROMSO, JUNE_EVENING));
    expectNoInvalidTimes(snapshotFor(TROMSO, JUNE_MORNING));
  });

  it("marks missing rows unavailable ('—', atMs 0) and keeps the real ones", () => {
    const snapshot = snapshotFor(TROMSO, JUNE_EVENING);
    const byId = Object.fromEntries(snapshot.schedule.rows.map((row) => [row.id, row]));
    for (const id of ["fajr", "maghrib", "isha"]) {
      expect(byId[id]).toMatchObject({ time: PRAYER_TIME_UNAVAILABLE, atMs: 0 });
    }
    for (const id of ["dhuhr", "asr"]) {
      expect(byId[id]?.time).toMatch(/^\d{2}:\d{2}$/);
      expect(byId[id]?.atMs).toBeGreaterThan(0);
    }
    for (const row of snapshot.schedule.tomorrowRows ?? []) {
      expect(Number.isFinite(row.atMs) && row.atMs >= 0).toBe(true);
      expect(row.time).not.toBe("Invalid Date");
    }
  });

  it("points the next-prayer section at a real instant", () => {
    const { nextPrayer: next } = snapshotFor(TROMSO, JUNE_EVENING);
    expect(next.prayerId).toBe("dhuhr");
    expect(next.targetTimeMs).toBeGreaterThan(JUNE_EVENING.getTime());
    expect(next.prayerTime).toMatch(/^\d{2}:\d{2}$/);
    expect(next.currentPrayerId).toBe("asr");
    expect(next.currentPrayerAtMs).toBeGreaterThan(0);
  });

  it("shows Suhoor / Iftar as unavailable with no countdown target", () => {
    const { ramadan } = snapshotFor(TROMSO, JUNE_EVENING);
    expect(ramadan.suhoorTime).toBe(PRAYER_TIME_UNAVAILABLE);
    expect(ramadan.iftarTime).toBe(PRAYER_TIME_UNAVAILABLE);
    expect(ramadan.targetTimeMs).toBe(0);
    expect(ramadan.minutesUntil).toBe(0);
    // No false claim that the fast is complete.
    expect(ramadan.countdownLabel).not.toBe("Fast complete for today");
  });

  it("control: Makkah rows and Ramadan times are all real", () => {
    const snapshot = snapshotFor(MAKKAH, JUNE_EVENING);
    expectNoInvalidTimes(snapshot);
    expect(snapshot.schedule.rows).toHaveLength(5);
    for (const row of snapshot.schedule.rows) {
      expect(row.time).toMatch(/^\d{2}:\d{2}$/);
      expect(row.atMs).toBeGreaterThan(0);
    }
    expect(snapshot.ramadan.suhoorTime).toMatch(/^\d{2}:\d{2}$/);
    expect(snapshot.ramadan.iftarTime).toMatch(/^\d{2}:\d{2}$/);
    expect(snapshot.ramadan.targetTimeMs).toBeGreaterThan(0);
  });
});

describe("Live Activity schedule at 69.65°N in June", () => {
  it("only schedules real instants", () => {
    const pushes = buildLiveActivityPushSchedule(snapshotFor(TROMSO, JUNE_EVENING), JUNE_EVENING);
    for (const push of pushes) {
      expect(Number.isFinite(Date.parse(push.executeAt))).toBe(true);
      if (push.staleAt) expect(Number.isFinite(Date.parse(push.staleAt))).toBe(true);
    }
    expectNoInvalidTimes(pushes);
  });
});

describe("Ramadan times at 69.65°N in June", () => {
  it("reports no suhoor / iftar time instead of an Invalid Date", () => {
    const info = getRamadanInfo(TROMSO, JUNE_EVENING);
    expect(info.suhoorEnds).toBeNull();
    expect(info.iftar).toBeNull();
  });

  it("control: Makkah has real suhoor / iftar instants", () => {
    const info = getRamadanInfo(MAKKAH, JUNE_EVENING);
    expect(isValidPrayerTime(info.suhoorEnds)).toBe(true);
    expect(isValidPrayerTime(info.iftar)).toBe(true);
  });
});

describe("Salah reminders at 69.65°N in June", () => {
  const prefs = {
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
    fontPrefs: { arabic: {}, translation: {} },
    favoriteZikrIds: [],
    favoriteZikrOrder: [],
    hasCompletedOnboarding: true,
  } as UserPreferences;

  function remindersFor(location: StoredLocation): BuiltReminder[] {
    const reminders: BuiltReminder[] = [];
    pushPrayerReminders(reminders, prefs, location, JUNE_MORNING, 0);
    return reminders;
  }

  it("skips the Salah with no time and never schedules an invalid or substituted fire time", () => {
    const reminders = remindersFor(TROMSO);
    for (const reminder of reminders) {
      expect(Number.isFinite(reminder.fireAt.getTime())).toBe(true);
    }
    const prayerIds = reminders
      .filter((r) => r.id.startsWith("prayer:"))
      .map((r) => r.id.split(":")[1]);
    expect(prayerIds).toEqual(expect.arrayContaining(["dhuhr", "asr"]));
    for (const missing of ["fajr", "maghrib", "isha", "witr"]) {
      expect(prayerIds).not.toContain(missing);
    }
    // Nothing for the missing Salah is armed under another time either.
    expect(reminders.some((r) => /:(fajr|maghrib|isha):/.test(r.id))).toBe(false);
  });

  it("control: Makkah arms all five fard reminders", () => {
    const prayerIds = remindersFor(MAKKAH)
      .filter((r) => r.id.startsWith("prayer:"))
      .map((r) => r.id.split(":")[1]);
    expect(prayerIds).toEqual(expect.arrayContaining(["fajr", "dhuhr", "asr", "maghrib", "isha"]));
  });
});
