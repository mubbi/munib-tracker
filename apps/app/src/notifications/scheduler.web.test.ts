import { handleExternalCommand } from "@/lib/external-commands";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import * as buildRemindersModule from "@/lib/notifications/build-reminders";
import {
  readNotificationPermissionUiState,
  requestNotificationPermission,
} from "@/lib/notifications/permissions";
import { getWebNotificationBlockingReason } from "@/lib/notifications/web-environment";
import {
  armWebReminderTimer,
  cancelWebReminderTimers,
  cancelWebSnoozeTimers,
  scheduleWebReminderTimers,
} from "@/lib/notifications/web-reminder-scheduler";
import { captureAppException } from "@/lib/sentry";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";

import {
  cancelAll,
  configureNotifications,
  getPermissionStatus,
  listScheduled,
  markFromNotification,
  requestPermission,
  rescheduleAll,
  snoozeNotification,
} from "./scheduler.web";

jest.mock("@/lib/notifications/web-reminder-scheduler", () => ({
  armWebReminderTimer: jest.fn(),
  cancelWebReminderTimers: jest.fn(),
  cancelWebSnoozeTimers: jest.fn(),
  scheduleWebReminderTimers: jest.fn(),
}));
jest.mock("@/lib/notifications/web-environment", () => ({
  getWebNotificationBlockingReason: jest.fn(() => null),
}));
jest.mock("@/lib/notifications/permissions", () => ({
  readNotificationPermissionUiState: jest.fn(async () => "granted"),
  requestNotificationPermission: jest.fn(),
}));
jest.mock("@/lib/external-commands", () => ({ handleExternalCommand: jest.fn(async () => {}) }));
jest.mock("@/lib/quran-companion/reminder-options", () => ({
  quranRevisionReminderOptions: jest.fn(async () => ({ revisionReminderEnabled: false })),
}));
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
const mockTracker = { prayerStatus: {} as Record<string, string> };
jest.mock("@/stores/tracker-store", () => ({
  trackerStore: {
    getState: () => ({
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      date: "2026-07-03",
      prayerStatus: mockTracker.prayerStatus,
    }),
  },
}));

const LOCATION: StoredLocation = { ...DEFAULT_LOCATION, source: "device", updatedAt: "2026-07-01" };
const prefs = (masterEnabled = true) =>
  buildUserPreferences({ notificationPrefs: buildNotificationPreferences({ masterEnabled }) });

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockTracker.prayerStatus = {};
});

describe("permissions", () => {
  it("configureNotifications is a no-op on web", async () => {
    await expect(configureNotifications()).resolves.toBeUndefined();
  });

  it("reports denied while the browser blocks notifications", async () => {
    (getWebNotificationBlockingReason as jest.Mock).mockReturnValueOnce("insecure-context");
    await expect(getPermissionStatus()).resolves.toBe("denied");
    expect(readNotificationPermissionUiState).not.toHaveBeenCalled();
  });

  it("otherwise reports the browser permission", async () => {
    await expect(getPermissionStatus()).resolves.toBe("granted");
  });

  it("requestPermission is the shared permission request", () => {
    expect(requestPermission).toBe(requestNotificationPermission);
  });
});

describe("rescheduleAll", () => {
  // Previously kept snoozes here, so a snoozed Salah still fired after the master
  // switch was turned off (MOB-Q-18).
  it("cancels every timer, snoozes included, when reminders are off", async () => {
    await rescheduleAll(prefs(false));
    expect(cancelWebReminderTimers).toHaveBeenCalledWith();
    expect(scheduleWebReminderTimers).not.toHaveBeenCalled();
  });

  describe("which armed snoozes survive a rebuild", () => {
    type Reminder = buildRemindersModule.BuiltReminder;
    const snooze = (prayerId?: string, prayerDateKey?: string) =>
      ({ id: "snooze:x", prayerId, prayerDateKey }) as Reminder;

    async function keepSnooze(over: Record<string, unknown> = {}) {
      await rescheduleAll({ ...prefs(), ...over } as never, LOCATION);
      const [keep] = (cancelWebSnoozeTimers as jest.Mock).mock.calls[0];
      return keep as (reminder: Reminder) => boolean;
    }

    it("keeps a pending Salah snooze and drops it during an excused period", async () => {
      expect((await keepSnooze())(snooze("asr", "2026-07-03"))).toBe(true);
      jest.clearAllMocks();
      expect((await keepSnooze({ activeExcusedReason: "hayd" }))(snooze("asr", "2026-07-03"))).toBe(
        false,
      );
    });

    it("drops it once that Salah is marked on the tracker's day", async () => {
      mockTracker.prayerStatus = { asr: "completed" };
      const keep = await keepSnooze();
      expect(keep(snooze("asr", "2026-07-03"))).toBe(false);
      expect(keep(snooze("asr", "2026-07-02"))).toBe(true);
      expect(keep(snooze())).toBe(true);
    });

    it("prunes snoozes before re-arming the rebuilt reminders", async () => {
      await rescheduleAll(prefs(), LOCATION);
      const pruneOrder = (cancelWebSnoozeTimers as jest.Mock).mock.invocationCallOrder[0];
      const scheduleOrder = (scheduleWebReminderTimers as jest.Mock).mock.invocationCallOrder[0];
      expect(pruneOrder).toBeLessThan(scheduleOrder);
    });
  });

  it("arms a timer per built reminder", async () => {
    await rescheduleAll(prefs(), LOCATION);
    const [reminders] = (scheduleWebReminderTimers as jest.Mock).mock.calls[0];
    expect(reminders.length).toBeGreaterThan(0);
  });

  it("reports instead of throwing when building reminders fails", async () => {
    jest.spyOn(buildRemindersModule, "buildReminders").mockImplementation(() => {
      throw new Error("crescent math");
    });
    await expect(rescheduleAll(prefs())).resolves.toBeUndefined();
    expect(captureAppException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { area: "notifications", phase: "reschedule" },
    });
  });

  it("cancelAll clears every web timer", async () => {
    await cancelAll();
    expect(cancelWebReminderTimers).toHaveBeenCalledWith();
  });

  it("a rebuild that was loading its inputs when cancelAll ran (data wipe) arms nothing", async () => {
    const pass = rescheduleAll(prefs(), LOCATION);
    await cancelAll();
    await pass;
    expect(scheduleWebReminderTimers).not.toHaveBeenCalled();
  });

  it("a rebuild still loading when reminders are switched off arms nothing", async () => {
    // Web passes aren't serialized: the older (master-on) pass must not re-arm
    // timers after the newer master-off pass cleared them.
    const stale = rescheduleAll(prefs(true), LOCATION);
    await rescheduleAll(prefs(false), LOCATION);
    await stale;
    expect(cancelWebReminderTimers).toHaveBeenCalledWith();
    expect(scheduleWebReminderTimers).not.toHaveBeenCalled();
  });

  it("only the newest of two overlapping rebuilds arms its reminders", async () => {
    const older = rescheduleAll(prefs(true), LOCATION);
    const newer = rescheduleAll(prefs(true), LOCATION);
    await Promise.all([older, newer]);
    expect(scheduleWebReminderTimers).toHaveBeenCalledTimes(1);
  });
});

describe("snoozeNotification", () => {
  const armed = () => (armWebReminderTimer as jest.Mock).mock.calls[0]?.[0];

  it("re-arms a fard reminder ten minutes out with its prayer metadata", async () => {
    const before = Date.now();
    await snoozeNotification({
      notification: {
        request: {
          content: {
            title: "Asr",
            body: "Time for Asr",
            data: {
              prayerId: "asr",
              prayerDate: "2026-07-03",
              channelId: "prayerAdhan",
              reminderId: "prayer:asr",
              route: "/home",
            },
          },
        },
      },
    });
    expect(armed()).toMatchObject({
      title: "Asr",
      body: "Time for Asr",
      channelId: "prayerAdhan",
      route: "/home",
      prayerId: "asr",
      prayerDateKey: "2026-07-03",
    });
    expect(armed().id).toMatch(/^snooze:prayer:asr:/);
    expect(armed().fireAt.getTime()).toBeGreaterThanOrEqual(before + 10 * 60_000);
  });

  it("uses defaults and no prayer metadata for an empty response", async () => {
    await snoozeNotification({});
    expect(armed()).toMatchObject({
      title: "Reminder",
      body: "",
      channelId: "prayer",
      route: "/tracker",
    });
    expect(armed().id).toMatch(/^snooze:prayer:/);
    expect(armed()).not.toHaveProperty("prayerId");
  });

  it("keys a sunnah snooze by prayer id without fard metadata", async () => {
    await snoozeNotification({
      notification: { request: { content: { data: { prayerId: "witr" } } } },
    });
    expect(armed().id).toMatch(/^snooze:witr:/);
    expect(armed()).not.toHaveProperty("prayerId");
  });
});

describe("markFromNotification", () => {
  it("marks the named fard prayer for its date", async () => {
    await markFromNotification({
      notification: {
        request: { content: { data: { prayerId: "isha", prayerDate: "2026-07-03" } } },
      },
    });
    expect(handleExternalCommand).toHaveBeenCalledWith({
      type: "mark-prayer",
      prayerId: "isha",
      date: "2026-07-03",
      source: "notification",
    });
  });

  it.each([
    ["no data", {}],
    [
      "a sunnah prayer",
      { notification: { request: { content: { data: { prayerId: "witr", prayerDate: "d" } } } } },
    ],
  ])("marks the current obligatory prayer for %s", async (_label, response) => {
    await markFromNotification(response);
    expect(handleExternalCommand).toHaveBeenCalledWith({
      type: "mark-current-obligatory",
      source: "notification",
    });
  });
});

describe("listScheduled", () => {
  it("is empty when reminders are off", async () => {
    await expect(listScheduled(prefs(false))).resolves.toEqual([]);
  });

  it("summarises the built reminders", async () => {
    const rows = await listScheduled(prefs(), LOCATION);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ id: expect.any(String), fireAt: expect.any(String) });
  });

  it("reports and returns nothing when building fails", async () => {
    jest.spyOn(buildRemindersModule, "buildReminders").mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(listScheduled(prefs())).resolves.toEqual([]);
    expect(captureAppException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { area: "notifications", phase: "list" },
    });
  });
});
