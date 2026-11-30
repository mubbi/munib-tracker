import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type {
  UserPreferences,
  VoluntaryFastEntry,
  VoluntaryFastingMap,
} from "@munib-tracker/shared/types";
import { addDays, getLocalDateString, weekdayOfDateKey } from "@munib-tracker/shared/utils";

import {
  hijriToGregorian,
  resetHijriAdjustmentCacheForTests,
  setHijriAdjustment,
  setHijriObserver,
} from "@/lib/hijri";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { reminderBudgetTier } from "@/lib/notifications/reminder-budget";
import { resolveVoluntaryFastingPrefs } from "@/lib/voluntary-fasting/prefs";
import { pushVoluntaryFastingReminders } from "@/lib/voluntary-fasting/reminders";

const LOCATION: StoredLocation = {
  ...DEFAULT_LOCATION,
  source: "device",
  updatedAt: "2026-07-01T00:00:00.000Z",
};

const makeFastEntry = (status: VoluntaryFastEntry["status"]): VoluntaryFastEntry => ({
  status,
  updatedAt: "2026-07-01T00:00:00.000Z",
});

const key = (y: number, m: number, d: number) => getLocalDateString(hijriToGregorian(y, m, d));
/** Morning of a local day (well before the 21:00 intent reminder). */
const morningOf = (dateKey: string) => new Date(`${dateKey}T08:00:00`);

function prefsWith(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return { ...DEFAULT_USER_PREFERENCES, madhhab: "hanafi", ...overrides };
}

function build(
  prefs: UserPreferences,
  now: Date,
  entries: VoluntaryFastingMap = {},
): BuiltReminder[] {
  const reminders: BuiltReminder[] = [];
  pushVoluntaryFastingReminders(reminders, prefs, LOCATION, now, 2, {
    voluntaryFastingEntries: entries,
  });
  return reminders;
}

beforeEach(() => {
  setHijriObserver(null);
  setHijriAdjustment(null);
  resetHijriAdjustmentCacheForTests();
});

describe("pushVoluntaryFastingReminders", () => {
  const arafah = key(1448, 12, 9);

  it("schedules the intent reminder the night before Arafah (tier 3)", () => {
    const reminders = build(prefsWith(), morningOf(addDays(arafah, -1)));
    const intent = reminders.find((r) => r.id === `fastIntent:${arafah}`);
    expect(intent).toBeDefined();
    expect(intent?.route).toBe(`/fasting?date=${arafah}`);
    expect(intent?.fireAt.getHours()).toBe(21);
    expect(reminderBudgetTier(intent?.priority ?? 0)).toBe(3);
  });

  it("adds the Arafah nudge two days ahead", () => {
    const reminders = build(prefsWith(), morningOf(addDays(arafah, -2)));
    expect(reminders.some((r) => r.id === `fastSeasonal:${arafah}`)).toBe(true);
  });

  it("skips days that already have an entry", () => {
    const reminders = build(prefsWith(), morningOf(addDays(arafah, -1)), {
      [arafah]: makeFastEntry("intended"),
    });
    expect(reminders.some((r) => r.id === `fastIntent:${arafah}`)).toBe(false);
  });

  it("pauses every fasting nudge during an excused period", () => {
    for (const reason of ["hayd", "sick", "travel"] as const) {
      expect(
        build(prefsWith({ activeExcusedReason: reason }), morningOf(addDays(arafah, -1))),
      ).toEqual([]);
    }
  });

  it("respects the seasonal toggle", () => {
    const prefs = prefsWith({
      notificationPrefs: {
        ...DEFAULT_USER_PREFERENCES.notificationPrefs,
        voluntaryFasting: { weekly: false, seasonal: false },
      },
    });
    expect(build(prefs, morningOf(addDays(arafah, -1)))).toEqual([]);
  });

  it("Mondays/Thursdays follow the weekly toggle (off by default)", () => {
    // A plain Monday in Rabi al-Awwal (no seasonal kind, not a White Day).
    let monday = key(1448, 3, 1);
    while (weekdayOfDateKey(monday) !== 1) monday = addDays(monday, 1);
    const evening = morningOf(addDays(monday, -1));
    expect(build(prefsWith(), evening).some((r) => r.id === `fastIntent:${monday}`)).toBe(false);
    const weeklyOn = prefsWith({
      notificationPrefs: {
        ...DEFAULT_USER_PREFERENCES.notificationPrefs,
        voluntaryFasting: { weekly: true, seasonal: true },
      },
    });
    expect(build(weeklyOn, evening).some((r) => r.id === `fastIntent:${monday}`)).toBe(true);
  });

  it("supports an Isha-relative intent time", () => {
    const prefs = prefsWith({
      voluntaryFasting: { ...resolveVoluntaryFastingPrefs(null), intentReminderTime: "isha+30" },
    });
    const intent = build(prefs, morningOf(addDays(arafah, -1))).find(
      (r) => r.id === `fastIntent:${arafah}`,
    );
    expect(intent).toBeDefined();
    // Read the hour in Makkah (LOCATION), not the runner's zone: Isha + 30 is
    // ~20:30 there, but getHours() on a UTC CI runner would see ~17:30.
    const makkahHour = Number(
      new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        hourCycle: "h23",
        timeZone: "Asia/Riyadh",
      }).format(intent?.fireAt),
    );
    expect(makkahHour).toBeGreaterThanOrEqual(19);
  });

  it("suhoor alarm (tier 2) only on intended days, when opted in", () => {
    const day = "2026-07-08";
    const entries = { [day]: makeFastEntry("intended") };
    const off = build(prefsWith(), morningOf("2026-07-07"), entries);
    expect(off.some((r) => r.id.startsWith("suhoor:"))).toBe(false);
    const prefs = prefsWith({
      voluntaryFasting: { ...resolveVoluntaryFastingPrefs(null), suhoorAlarm: true },
    });
    const suhoor = build(prefs, morningOf("2026-07-07"), entries).find(
      (r) => r.id === `suhoor:${day}`,
    );
    expect(suhoor).toBeDefined();
    expect(reminderBudgetTier(suhoor?.priority ?? 0)).toBe(2);
    expect(suhoor?.body).not.toMatch(/hayd|qaza/i);
  });
});

describe("pushVoluntaryFastingReminders edge cases", () => {
  const arafah = key(1448, 12, 9);
  const whiteDaysOn = (overrides: Partial<UserPreferences["notificationPrefs"]> = {}) =>
    prefsWith({
      notificationPrefs: {
        ...DEFAULT_USER_PREFERENCES.notificationPrefs,
        whiteDays: true,
        ...overrides,
      },
    });
  const intentIds = (reminders: BuiltReminder[]) =>
    reminders.filter((r) => r.id.startsWith("fastIntent:")).map((r) => r.id);

  it("falls back to 21:00 for an Isha-relative time without a real location", () => {
    const prefs = prefsWith({
      voluntaryFasting: { ...resolveVoluntaryFastingPrefs(null), intentReminderTime: "isha+30" },
    });
    const reminders: BuiltReminder[] = [];
    pushVoluntaryFastingReminders(
      reminders,
      prefs,
      DEFAULT_LOCATION,
      morningOf(addDays(arafah, -1)),
      1,
      {
        voluntaryFastingEntries: {},
      },
    );
    const intent = reminders.find((r) => r.id === `fastIntent:${arafah}`);
    expect(intent?.fireAt.getHours()).toBe(21);
    expect(intent?.fireAt.getMinutes()).toBe(0);
  });

  it("treats a missing input as an empty log", () => {
    const reminders: BuiltReminder[] = [];
    pushVoluntaryFastingReminders(
      reminders,
      prefsWith(),
      LOCATION,
      morningOf(addDays(arafah, -1)),
      1,
    );
    expect(intentIds(reminders)).toEqual([`fastIntent:${arafah}`]);
  });

  it("leaves a White Day to its own nudge when White Days notifications are on", () => {
    // 13 Rabi al-Awwal: a White Day (possibly also Mon/Thu), no other seasonal kind.
    const whiteDay = key(1448, 3, 13);
    const evening = morningOf(addDays(whiteDay, -1));
    expect(intentIds(build(prefsWith(), evening))).toContain(`fastIntent:${whiteDay}`);
    expect(intentIds(build(whiteDaysOn(), evening))).not.toContain(`fastIntent:${whiteDay}`);
  });

  it("still sends the Arafah intent when White Days notifications are on", () => {
    const reminders = build(whiteDaysOn(), morningOf(addDays(arafah, -1)));
    expect(intentIds(reminders)).toContain(`fastIntent:${arafah}`);
  });

  it("a weekly-only day with White Days on still follows the weekly toggle", () => {
    let monday = key(1448, 3, 1);
    while (weekdayOfDateKey(monday) !== 1) monday = addDays(monday, 1);
    const prefs = whiteDaysOn({ voluntaryFasting: { weekly: true, seasonal: true } });
    const reminders = build(prefs, morningOf(addDays(monday, -1)));
    expect(intentIds(reminders)).toContain(`fastIntent:${monday}`);
  });

  it("drops the Arafah two-days-ahead nudge once its fire time has passed", () => {
    const lateEvening = new Date(`${addDays(arafah, -2)}T23:30:00`);
    const reminders = build(prefsWith(), lateEvening);
    expect(reminders.some((r) => r.id === `fastSeasonal:${arafah}`)).toBe(false);
    // The next evening still gets its nudge horizon.
    expect(
      build(prefsWith(), morningOf(addDays(arafah, -2))).some(
        (r) => r.id === `fastSeasonal:${arafah}`,
      ),
    ).toBe(true);
  });

  it("skips today's suhoor alarm once Fajr − 45 min has passed but keeps tomorrow's", () => {
    const today = "2026-07-08";
    const tomorrow = addDays(today, 1);
    const prefs = prefsWith({
      voluntaryFasting: { ...resolveVoluntaryFastingPrefs(null), suhoorAlarm: true },
    });
    const reminders = build(prefs, new Date(`${today}T12:00:00`), {
      [today]: makeFastEntry("intended"),
      [tomorrow]: makeFastEntry("intended"),
    });
    const ids = reminders.filter((r) => r.id.startsWith("suhoor:")).map((r) => r.id);
    expect(ids).toEqual([`suhoor:${tomorrow}`]);
  });
});
