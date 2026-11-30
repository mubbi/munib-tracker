import { DEFAULT_NOTIFICATION_PREFERENCES } from "@munib-tracker/shared/constants";
import type { UserPreferences } from "@munib-tracker/shared/types";

import { autoQazaWindows } from "@/lib/auto-qaza/rules";
import { computeLocationPrayerTimes, type StoredLocation } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { buildReminders } from "@/lib/notifications/build-reminders";
import { pushAcceptanceHourReminders } from "@/lib/notifications/calendar-reminders";
import {
  armWebReminderTimer,
  cancelWebReminderTimers,
  setWebReminderFireHandler,
} from "@/lib/notifications/web-reminder-scheduler";
import { detectNightPrayerBounds, detectNightPrayerWallClock } from "@/lib/prayer-times";
import {
  celestialPosition,
  dayTimelinePosition,
  type SkyMarkers,
  skyMarkersFor,
  skyPhaseForTime,
} from "@/lib/sky";
import { prayerDayAnchor } from "@/lib/time";
import {
  MAKKAH_SET,
  MIDNIGHT_SUN_EVENING,
  MIDNIGHT_SUN_NOON,
  POLAR_NIGHT_EVENING,
  POLAR_NIGHT_NOON,
  TROMSO,
} from "@/test-support/fixtures/high-latitude";

/**
 * Consumers of computed prayer times at 69.65°N (midnight sun in June, polar
 * night in December): a missing time is "no time" — never NaN downstream, never
 * a crash, never a substituted time, never a Salah judged on a time that does
 * not exist. Makkah is the normal-latitude control.
 */

function markersAt(location: StoredLocation, now: Date): SkyMarkers {
  const anchor = prayerDayAnchor(now, location.timeZone);
  return skyMarkersFor(computeLocationPrayerTimes(location, anchor), location.latitude, anchor);
}

describe("sky / timeline visuals", () => {
  it("shows a daytime sky with the sun up under the midnight sun (never night at noon)", () => {
    const noon = markersAt(TROMSO, MIDNIGHT_SUN_NOON);
    expect(noon.polar).toBe("day");
    expect(skyPhaseForTime(MIDNIGHT_SUN_NOON, noon)).not.toBe("night");
    expect(skyPhaseForTime(MIDNIGHT_SUN_EVENING, markersAt(TROMSO, MIDNIGHT_SUN_EVENING))).toBe(
      "afternoon",
    );
    const sun = celestialPosition(MIDNIGHT_SUN_EVENING, markersAt(TROMSO, MIDNIGHT_SUN_EVENING));
    expect(sun.body).toBe("sun");
    expect(Number.isFinite(sun.x) && Number.isFinite(sun.y)).toBe(true);
  });

  it("shows twilight / night, never a sunlit sky, in the polar night", () => {
    const noon = markersAt(TROMSO, POLAR_NIGHT_NOON);
    expect(noon.polar).toBe("night");
    expect(["dawn", "dusk", "night"]).toContain(skyPhaseForTime(POLAR_NIGHT_NOON, noon));
    const evening = markersAt(TROMSO, POLAR_NIGHT_EVENING);
    expect(skyPhaseForTime(POLAR_NIGHT_EVENING, evening)).toBe("night");
    const moon = celestialPosition(POLAR_NIGHT_EVENING, evening);
    expect(moon.body).not.toBe("sun");
    expect(Number.isFinite(moon.x) && Number.isFinite(moon.y)).toBe(true);
  });

  it.each([
    ["midnight sun, noon", MIDNIGHT_SUN_NOON],
    ["midnight sun, evening", MIDNIGHT_SUN_EVENING],
    ["polar night, noon", POLAR_NIGHT_NOON],
    ["polar night, evening", POLAR_NIGHT_EVENING],
  ])("keeps the prayer-row position a real fraction (%s)", (_label, now) => {
    const position = dayTimelinePosition(now, markersAt(TROMSO, now));
    expect(Number.isFinite(position)).toBe(true);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(position).toBeLessThanOrEqual(1);
  });

  it("control: Makkah keeps its usual phases and no polar flag", () => {
    const markers = markersAt(MAKKAH_SET, MIDNIGHT_SUN_NOON);
    expect(markers.polar).toBeUndefined();
    // 13:00 in Makkah: after Dhuhr, before Asr.
    expect(skyPhaseForTime(MIDNIGHT_SUN_NOON, markers)).toBe("noon");
    expect(celestialPosition(MIDNIGHT_SUN_NOON, markers).body).toBe("sun");
  });
});

describe("Tahajjud / last third of the night", () => {
  it("reports no night (null) instead of throwing on a missing Maghrib / Fajr", () => {
    const coords = { latitude: TROMSO.latitude, longitude: TROMSO.longitude };
    expect(() =>
      detectNightPrayerBounds(
        coords,
        MIDNIGHT_SUN_EVENING,
        TROMSO.method,
        TROMSO.madhab,
        undefined,
        TROMSO.timeZone,
      ),
    ).not.toThrow();
    expect(
      detectNightPrayerBounds(
        coords,
        MIDNIGHT_SUN_EVENING,
        TROMSO.method,
        TROMSO.madhab,
        undefined,
        TROMSO.timeZone,
      ),
    ).toBeNull();
    expect(
      detectNightPrayerWallClock(
        coords,
        MIDNIGHT_SUN_EVENING,
        TROMSO.method,
        TROMSO.madhab,
        undefined,
        TROMSO.timeZone,
      ),
    ).toBeNull();
  });

  it("control: Makkah has a real night", () => {
    const coords = { latitude: MAKKAH_SET.latitude, longitude: MAKKAH_SET.longitude };
    const bounds = detectNightPrayerBounds(
      coords,
      MIDNIGHT_SUN_EVENING,
      undefined,
      undefined,
      undefined,
      "Asia/Riyadh",
    );
    expect(bounds?.fajrAt.getTime()).toBeGreaterThan(
      bounds?.maghribAt.getTime() ?? Number.POSITIVE_INFINITY,
    );
  });
});

describe("auto-qaza", () => {
  it("never judges a Salah on a time that does not exist", () => {
    const windows = autoQazaWindows(
      TROMSO,
      new Date("2026-05-10T00:00:00.000Z"),
      new Date("2026-05-17T00:00:00.000Z"),
      { witr: true },
    );
    for (const window of windows) expect(Number.isFinite(window.endsAt.getTime())).toBe(true);
    // Deep in the midnight sun nothing is judged at all.
    expect(
      autoQazaWindows(
        TROMSO,
        new Date("2026-06-18T00:00:00.000Z"),
        new Date("2026-06-21T00:00:00.000Z"),
        {
          witr: true,
        },
      ),
    ).toEqual([]);
  });

  it("control: Makkah has every window", () => {
    const windows = autoQazaWindows(
      MAKKAH_SET,
      new Date("2026-06-18T00:00:00.000Z"),
      new Date("2026-06-19T00:00:00.000Z"),
    );
    expect(new Set(windows.map((w) => w.prayerId))).toEqual(
      new Set(["fajr", "dhuhr", "asr", "maghrib", "isha"]),
    );
  });
});

describe("reminders built from a missing time", () => {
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
      muhasabah: true,
    },
    prayerAlerts: {},
    fontPrefs: { arabic: {}, translation: {} },
    favoriteZikrIds: [],
    favoriteZikrOrder: [],
    hasCompletedOnboarding: true,
  } as UserPreferences;

  it("never returns a reminder with an invalid fire time (e.g. muhasabah at Isha + 90)", () => {
    const reminders = buildReminders(prefs, TROMSO, MIDNIGHT_SUN_NOON, {
      muhasabah: { time: "isha+90", reviewedDates: [] },
    });
    for (const reminder of reminders) {
      expect({ id: reminder.id, finite: Number.isFinite(reminder.fireAt.getTime()) }).toEqual({
        id: reminder.id,
        finite: true,
      });
    }
    expect(reminders.some((r) => r.id.startsWith("muhasabah"))).toBe(false);
  });

  it("skips Friday's hour of acceptance when there is no Maghrib to end it", () => {
    const reminders: BuiltReminder[] = [];
    pushAcceptanceHourReminders(reminders, TROMSO, new Date("2026-06-18T08:00:00.000Z"), true);
    expect(reminders).toEqual([]);

    const control: BuiltReminder[] = [];
    pushAcceptanceHourReminders(control, MAKKAH_SET, new Date("2026-06-18T08:00:00.000Z"), true);
    expect(control.length).toBeGreaterThan(0);
  });

  it("the web scheduler never arms a timer with a NaN delay (it would fire at once)", () => {
    jest.useFakeTimers();
    try {
      const fired = jest.fn();
      setWebReminderFireHandler(fired);
      armWebReminderTimer({
        id: "muhasabah:x",
        fireAt: new Date(Number.NaN),
        title: "t",
        body: "b",
        channelId: "zikr",
        repeat: "date",
        route: "/",
        priority: 1,
      } as BuiltReminder);
      jest.runOnlyPendingTimers();
      expect(fired).not.toHaveBeenCalled();
    } finally {
      cancelWebReminderTimers();
      setWebReminderFireHandler(null);
      jest.useRealTimers();
    }
  });
});
