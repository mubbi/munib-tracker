import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { UserPreferences } from "@munib-tracker/shared/types";

import { PrayerRepository } from "@/db";
import { rescheduleReminders } from "@/lib/notifications/reschedule";
import { rawatibNudgeOptions, requestRawatibNudgeReschedule } from "@/lib/rawatib-nudge";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

jest.mock("@/lib/notifications/reschedule", () => ({
  rescheduleReminders: jest.fn(async () => undefined),
}));

const reschedule = rescheduleReminders as jest.Mock;

/** Nudge opted in: master on, rawatib nudge on, rawatib tracking enabled. */
function nudgePrefs(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return {
    ...DEFAULT_USER_PREFERENCES,
    rawatib: { enabled: true, extras: [] },
    notificationPrefs: {
      ...DEFAULT_USER_PREFERENCES.notificationPrefs,
      masterEnabled: true,
      rawatibNudge: true,
    },
    ...overrides,
  };
}

/** Local noon on 2026-07-06 (the fixture logs' date). */
const NOON = new Date(2026, 6, 6, 12, 0, 0);
const localIso = (hours: number, minutes: number) =>
  new Date(2026, 6, 6, hours, minutes, 0).toISOString();

describe("rawatibNudgeOptions", () => {
  let getByDate: jest.SpyInstance;

  beforeEach(() => {
    getByDate = jest.spyOn(PrayerRepository, "getByDate");
  });
  afterEach(() => {
    getByDate.mockRestore();
  });

  it("returns nothing (and reads no logs) when the user has not opted in", async () => {
    await expect(rawatibNudgeOptions(DEFAULT_USER_PREFERENCES, NOON)).resolves.toEqual({});
    expect(getByDate).not.toHaveBeenCalled();
  });

  it("keeps only nudges that fire after now", async () => {
    getByDate.mockResolvedValue([
      // Fajr marked early in the morning: its nudge already passed.
      buildPrayerLog({ prayerId: "fajr", updatedAt: localIso(5, 30) }),
      // Dhuhr marked 5 minutes ago: its nudge (10 min later) is still ahead.
      buildPrayerLog({ prayerId: "dhuhr", updatedAt: localIso(11, 55) }),
    ]);
    const result = await rawatibNudgeOptions(nudgePrefs(), NOON);
    expect(getByDate).toHaveBeenCalledWith("2026-07-06");
    expect(result.rawatibNudges).toEqual([
      { parent: "dhuhr", rawatib: "dhuhr_after", fireAt: new Date(2026, 6, 6, 12, 5, 0) },
    ]);
  });

  it("returns nothing when the prayer logs can't be read", async () => {
    getByDate.mockRejectedValue(new Error("storage"));
    await expect(rawatibNudgeOptions(nudgePrefs(), NOON)).resolves.toEqual({});
  });

  it("defaults to the stored preferences and the current time", async () => {
    await setPreferences(nudgePrefs());
    getByDate.mockResolvedValue([]);
    await expect(rawatibNudgeOptions()).resolves.toEqual({ rawatibNudges: [] });
    expect(getByDate).toHaveBeenCalledTimes(1);
    await resetPreferences();
  });
});

describe("requestRawatibNudgeReschedule", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    reschedule.mockClear();
  });
  afterEach(async () => {
    jest.useRealTimers();
    await resetPreferences();
  });

  it("does nothing for users without the nudge", async () => {
    await resetPreferences();
    requestRawatibNudgeReschedule();
    jest.advanceTimersByTime(5_000);
    expect(reschedule).not.toHaveBeenCalled();
  });

  it("debounces repeated requests into one reschedule", async () => {
    await setPreferences(nudgePrefs());
    requestRawatibNudgeReschedule();
    jest.advanceTimersByTime(1_000);
    requestRawatibNudgeReschedule();
    jest.advanceTimersByTime(1_000);
    expect(reschedule).not.toHaveBeenCalled();
    jest.advanceTimersByTime(500);
    expect(reschedule).toHaveBeenCalledTimes(1);
  });

  it("swallows a failed reschedule", async () => {
    await setPreferences(nudgePrefs());
    reschedule.mockRejectedValueOnce(new Error("scheduler"));
    requestRawatibNudgeReschedule();
    jest.advanceTimersByTime(1_500);
    expect(reschedule).toHaveBeenCalledTimes(1);
    // The rejection is handled: flushing microtasks raises nothing.
    await Promise.resolve();
  });
});
