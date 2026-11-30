import type { UserPreferences } from "@munib-tracker/shared/types";
import { screen } from "@testing-library/react-native";

import { FocusSoftPrompt } from "@/components/focus-lock/focus-soft-prompt";
import en from "@/i18n/en.json";
import { buildFocusDays } from "@/lib/focus-lock/inputs";
import { asTranslate, toNativeWindows } from "@/lib/focus-lock/payload";
import { type FocusWindow, planFocusWindows } from "@/lib/focus-lock/plan";
import { DEFAULT_FOCUS_LOCK_PREFS } from "@/lib/focus-lock/prefs";
import { computeLocationPrayerTimes, type StoredLocation } from "@/lib/location";
import { buildMuhasabahReminders, muhasabahUsesEstimate } from "@/lib/muhasabah/reminders";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { pushDhulHijjahReminders } from "@/lib/notifications/dhul-hijjah-reminders";
import { pushPreferredTimeReminders } from "@/lib/notifications/preferred-time-reminders";
import { ESTIMATE_NOTE_KEY, withEstimateNote } from "@/lib/polar-estimate-note";
import { isPrayerTimeEstimated } from "@/lib/prayer-times";
import { prayerDayAnchor } from "@/lib/time";
import {
  MAKKAH_SET,
  MIDNIGHT_SUN_NOON,
  TROMSO,
  tromsoWith,
} from "@/test-support/fixtures/high-latitude";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";
import { DHUL_HIJJAH_1448, noonOf } from "@/test-support/fixtures/seasonal";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

/**
 * Nudges that fire off a Salah time without showing it say "Based on an
 * estimated Salah time." on a polar-region estimated day — and nothing extra
 * anywhere else. Tromsø in the midnight sun vs Makkah (and Tromsø with no
 * estimate, where the time is simply missing).
 */

const NOTE = en.polar.basedOnEstimate;
const ESTIMATING = tromsoWith("latitude45");

describe("withEstimateNote", () => {
  const t = (key: string) => `<${key}>`;

  it("adds the one shared phrase only when the time is estimated", () => {
    expect(ESTIMATE_NOTE_KEY).toBe("polar.basedOnEstimate");
    expect(NOTE).toBe("Based on an estimated Salah time.");
    expect(withEstimateNote("Body.", true, t)).toBe("Body. <polar.basedOnEstimate>");
    expect(withEstimateNote("Body.", false, t)).toBe("Body.");
  });
});

describe("muhasabah at Isha + 90", () => {
  const build = (location: StoredLocation, time: "isha+90" | "22:30" | "bedtime") =>
    buildMuhasabahReminders({
      location,
      now: MIDNIGHT_SUN_NOON,
      bedtime: "22:30",
      reminder: { time, reviewedDates: [] },
      priority: 1,
    });

  it("Tromsø, estimated Isha: the body carries the note", () => {
    const reminders = build(ESTIMATING, "isha+90");
    expect(reminders.length).toBeGreaterThan(0);
    for (const reminder of reminders) {
      expect(reminder.body).toBe(`${en.muhasabah.notif.body} ${NOTE}`);
      expect(Number.isFinite(reminder.fireAt.getTime())).toBe(true);
    }
  });

  it("a fixed clock time or bedtime is not based on a Salah time: no note", () => {
    for (const time of ["22:30", "bedtime"] as const) {
      const reminders = build(ESTIMATING, time);
      expect(reminders.length).toBeGreaterThan(0);
      for (const reminder of reminders) expect(reminder.body).toBe(en.muhasabah.notif.body);
    }
    const anchor = prayerDayAnchor(MIDNIGHT_SUN_NOON, ESTIMATING.timeZone);
    expect(muhasabahUsesEstimate(anchor, "22:30", ESTIMATING)).toBe(false);
    expect(muhasabahUsesEstimate(anchor, "isha+90", ESTIMATING)).toBe(true);
    expect(muhasabahUsesEstimate(anchor, "isha+90", { ...ESTIMATING, source: "default" })).toBe(
      false,
    );
  });

  it("control: Makkah's Isha is its own — unchanged body", () => {
    const reminders = build(MAKKAH_SET, "isha+90");
    expect(reminders.length).toBeGreaterThan(0);
    for (const reminder of reminders) expect(reminder.body).toBe(en.muhasabah.notif.body);
  });
});

describe("takbir after Salah (days of Tashriq)", () => {
  const prefs = buildUserPreferences({
    notificationPrefs: buildNotificationPreferences({ dhulHijjah: false, takbirTashriq: true }),
    madhhab: "hanafi",
  });
  // The last day of Tashriq 1448 (19 May 2027) falls in Tromsø's midnight sun.
  const startOfDay = new Date(noonOf(DHUL_HIJJAH_1448.lastTashriq).getTime() - 11 * 3600_000);

  const takbir = (location: StoredLocation) => {
    const out: BuiltReminder[] = [];
    pushDhulHijjahReminders(out, prefs, location, startOfDay, 1, {
      dhulHijjah: { intendsUdhiyahByYear: {} },
    });
    return out.filter((r) => r.id.startsWith("takbirTashriq:"));
  };

  it("Tromsø: a takbir nudge after an estimated Salah time carries the note", () => {
    // No `timeZone`, like the other Dhul-Hijjah suites: the Hijri day is the local day.
    const location = { ...ESTIMATING, timeZone: undefined };
    const times = computeLocationPrayerTimes(location, prayerDayAnchor(startOfDay));
    const reminders = takbir(location);
    expect(reminders.length).toBeGreaterThan(0);
    let noted = 0;
    for (const reminder of reminders) {
      const prayer = reminder.id.split(":")[2] as "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";
      const estimated = isPrayerTimeEstimated(prayer, times);
      expect({ prayer, noted: reminder.body.endsWith(` ${NOTE}`) }).toEqual({
        prayer,
        noted: estimated,
      });
      if (estimated) noted += 1;
    }
    expect(noted).toBeGreaterThan(0);
  });

  it("control: Makkah — no takbir nudge carries the note", () => {
    const reminders = takbir({ ...MAKKAH_SET, timeZone: undefined });
    expect(reminders.length).toBeGreaterThan(0);
    for (const reminder of reminders) expect(reminder.body).not.toContain(NOTE);
  });
});

describe("preferred-time reminders", () => {
  const prefs: UserPreferences = buildUserPreferences({
    madhhab: "hanafi",
    notificationPrefs: buildNotificationPreferences({ preferredTime: true }),
  });
  const preferred = (location: StoredLocation, now: Date) => {
    const out: BuiltReminder[] = [];
    pushPreferredTimeReminders(out, prefs, location, now, 1);
    return out;
  };

  it("Tromsø: a band drawn between estimated times carries the note", () => {
    const reminders = preferred(ESTIMATING, new Date("2026-06-18T22:30:00.000Z"));
    expect(reminders.length).toBeGreaterThan(0);
    for (const reminder of reminders) {
      expect(reminder.body.endsWith(` ${NOTE}`)).toBe(true);
      expect(Number.isFinite(reminder.fireAt.getTime())).toBe(true);
    }
  });

  it("control: Makkah — the usual body", () => {
    const reminders = preferred(MAKKAH_SET, new Date("2026-06-18T21:30:00.000Z"));
    expect(reminders.length).toBeGreaterThan(0);
    for (const reminder of reminders) expect(reminder.body).not.toContain(NOTE);
  });
});

describe("focus-lock window", () => {
  const prefs = { ...DEFAULT_FOCUS_LOCK_PREFS, enabled: true };
  const t = asTranslate((key: string, options?: Record<string, unknown>) =>
    key === ESTIMATE_NOTE_KEY ? NOTE : options ? `${key}:${JSON.stringify(options)}` : key,
  );
  const plan = (location: StoredLocation, iqamah?: (date: string, prayer: string) => string) => {
    const days = buildFocusDays(location, MIDNIGHT_SUN_NOON, iqamah ?? null);
    return {
      days,
      windows: planFocusWindows({
        prefs: iqamah ? { ...prefs, start: { anchor: "iqamah", offsetMin: 0 } } : prefs,
        days,
        now: MIDNIGHT_SUN_NOON,
      }),
    };
  };

  it("Tromsø: windows on estimated adhan times are flagged and the shield says so", () => {
    const { days, windows } = plan(ESTIMATING);
    expect(days[0]?.estimated).toMatchObject({ fajr: true, asr: true, maghrib: true, isha: true });
    // Dhuhr on the same meridian is the place's own time.
    expect(days[0]?.estimated?.dhuhr).toBeUndefined();

    const asr = windows.find((w) => w.prayers.includes("asr"));
    const dhuhr = windows.find((w) => w.id.endsWith(":dhuhr") || w.id.endsWith(":jumuah"));
    expect(asr?.estimated).toBe(true);
    expect(dhuhr?.estimated).toBeUndefined();

    const native = toNativeWindows(windows, t);
    const bodyOf = (w: FocusWindow | undefined) => native.find((n) => n.id === w?.id)?.body;
    expect(bodyOf(asr)).toBe(`focusLock.shield.body ${NOTE}`);
    expect(bodyOf(dhuhr)).toBe("focusLock.shield.body");
  });

  it("a merged window is estimated when any of its Salah is", () => {
    // Nearest latitude packs Maghrib and Isha minutes apart: one merged window.
    const { windows } = plan(tromsoWith("nearestLatitude"));
    const merged = windows.find((w) => w.prayers.length > 1);
    expect(merged?.prayers).toEqual(expect.arrayContaining(["maghrib", "isha"]));
    expect(merged?.estimated).toBe(true);
  });

  it("a window anchored to the masjid's iqamah is never called estimated", () => {
    const { windows } = plan(ESTIMATING, (_date, prayer) => (prayer === "asr" ? "17:30" : ""));
    const asr = windows.find((w) => w.prayers.includes("asr"));
    expect(asr?.anchor).toBe("iqamah");
    expect(asr?.estimated).toBeUndefined();
  });

  it("controls: Makkah, and Tromsø with no estimate — nothing is flagged", () => {
    for (const location of [MAKKAH_SET, TROMSO]) {
      const { days, windows } = plan(location);
      expect(days.every((day) => day.estimated === undefined)).toBe(true);
      expect(windows.some((w) => w.estimated)).toBe(false);
      for (const window of toNativeWindows(windows, t)) expect(window.body).not.toContain(NOTE);
    }
  });

  describe("soft in-app prompt", () => {
    const window = (estimated: boolean): FocusWindow => ({
      id: "2026-06-19:asr",
      date: "2026-06-19",
      prayers: ["asr"],
      start: new Date("2026-06-19T14:55:00.000Z"),
      end: new Date("2026-06-19T15:15:00.000Z"),
      anchor: "adhan",
      ...(estimated ? { estimated: true } : null),
    });
    const prompt = (estimated: boolean) =>
      renderWithTheme(
        <FocusSoftPrompt
          window={window(estimated)}
          mode="gentle"
          emergencyLeft={1}
          onUnlock={jest.fn()}
          onDismiss={jest.fn()}
        />,
      );

    it("adds the line for a window on an estimated time", async () => {
      await prompt(true);
      expect(screen.getByTestId("focus-soft-estimated").props.children).toBe(NOTE);
    });

    it("shows nothing extra on a normal window", async () => {
      await prompt(false);
      expect(screen.queryByTestId("focus-soft-estimated")).toBeNull();
      expect(screen.queryByText(NOTE)).toBeNull();
    });
  });
});
