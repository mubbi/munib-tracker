import type { UserPreferences } from "@munib-tracker/shared/types";

import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import { type BuiltReminder, buildReminders } from "@/lib/notifications/build-reminders";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";
import { usePlatform } from "@/test-support/platform";

/** Same coords as the seeded fallback, but marked as a real fix so prayer reminders schedule. */
const SET_LOCATION: StoredLocation = {
  ...DEFAULT_LOCATION,
  source: "device",
  updatedAt: "2026-07-01T00:00:00.000Z",
};

// jest.mock is hoisted above the imports, so expo-notifications and the
// permission/platform helpers are mocked before scheduler.ts imports them.
jest.mock("expo-notifications", () => ({
  __esModule: true,
  SchedulableTriggerInputTypes: {
    DAILY: "daily",
    DATE: "date",
    TIME_INTERVAL: "timeInterval",
  },
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn().mockResolvedValue(undefined),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getNotificationChannelsAsync: jest.fn().mockResolvedValue([]),
  deleteNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  cancelAllScheduledNotificationsAsync: jest.fn().mockResolvedValue(undefined),
  scheduleNotificationAsync: jest.fn().mockResolvedValue("id"),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  getPresentedNotificationsAsync: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/lib/notifications/platform", () => ({
  isLocalNotificationSupported: jest.fn(() => true),
}));

jest.mock("@/lib/notifications/permissions", () => ({
  readNotificationPermissionUiState: jest.fn().mockResolvedValue("granted"),
  requestNotificationPermission: jest.fn(),
}));

const mockTracker = {
  date: "2026-07-03",
  prayerStatus: {} as Record<string, string>,
};

jest.mock("@/stores/tracker-store", () => ({
  trackerStore: {
    getState: () => ({
      qazaCounters: [],
      roza: { remaining: 0, completed: 0 },
      date: mockTracker.date,
      prayerStatus: mockTracker.prayerStatus,
    }),
  },
}));

jest.mock("@/lib/external-commands/native-bridge", () => ({
  nativeEnqueueCommand: jest.fn().mockResolvedValue(undefined),
}));

import * as Notifications from "expo-notifications";

import { nativeEnqueueCommand } from "@/lib/external-commands/native-bridge";
import { readNotificationPermissionUiState } from "@/lib/notifications/permissions";
import { isLocalNotificationSupported } from "@/lib/notifications/platform";

import {
  cancelAll,
  configureNotifications,
  getPermissionStatus,
  listScheduled,
  MARK_ACTION_IDENTIFIER,
  markFromNotification,
  osTriggerForReminder,
  rescheduleAll,
  setReminderMarkActionOpensApp,
  shouldArmReminder,
  snoozeNotification,
  syncAdhanChannel,
} from "./scheduler";

const mockCancelAll = Notifications.cancelAllScheduledNotificationsAsync as jest.MockedFunction<
  typeof Notifications.cancelAllScheduledNotificationsAsync
>;
const mockSchedule = Notifications.scheduleNotificationAsync as jest.MockedFunction<
  typeof Notifications.scheduleNotificationAsync
>;
const mockGetAll = Notifications.getAllScheduledNotificationsAsync as jest.MockedFunction<
  typeof Notifications.getAllScheduledNotificationsAsync
>;
const mockGetPresented = Notifications.getPresentedNotificationsAsync as jest.MockedFunction<
  typeof Notifications.getPresentedNotificationsAsync
>;
const mockPermission = readNotificationPermissionUiState as jest.MockedFunction<
  typeof readNotificationPermissionUiState
>;
const mockSupported = isLocalNotificationSupported as jest.MockedFunction<
  typeof isLocalNotificationSupported
>;

function makePrefs(over: Partial<UserPreferences["notificationPrefs"]> = {}): UserPreferences {
  return buildUserPreferences({ notificationPrefs: buildNotificationPreferences(over) });
}

/** Order of trigger-type resolution matters — pin the enum values from the mock. */
const TRIGGER = Notifications.SchedulableTriggerInputTypes;

beforeEach(() => {
  mockCancelAll.mockClear();
  mockCancelAll.mockResolvedValue(undefined);
  mockSchedule.mockClear();
  mockSchedule.mockResolvedValue("id");
  mockGetAll.mockReset();
  mockGetAll.mockResolvedValue([]);
  mockGetPresented.mockReset();
  mockGetPresented.mockResolvedValue([]);
  mockSupported.mockReturnValue(true);
  mockPermission.mockResolvedValue("granted");
  mockTracker.date = "2026-07-03";
  mockTracker.prayerStatus = {};
});

describe("rescheduleAll", () => {
  it("cancels existing notifications then schedules one per built reminder", async () => {
    const prefs = makePrefs();
    await rescheduleAll(prefs, SET_LOCATION);

    // buildReminders with the same prefs/location is the source of truth for the count.
    const expected = buildReminders(prefs, SET_LOCATION);

    expect(mockCancelAll).toHaveBeenCalledTimes(1);
    expect(mockSchedule).toHaveBeenCalledTimes(expected.length);
    expect(expected.length).toBeGreaterThan(0);

    // Cancel must run before any schedule call.
    const cancelOrder = mockCancelAll.mock.invocationCallOrder[0];
    const firstScheduleOrder = mockSchedule.mock.invocationCallOrder[0];
    expect(cancelOrder).toBeLessThan(firstScheduleOrder);
  });

  it("cancels but schedules nothing when masterEnabled is false", async () => {
    await rescheduleAll(makePrefs({ masterEnabled: false }), SET_LOCATION);

    expect(mockCancelAll).toHaveBeenCalledTimes(1);
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("schedules nothing when permission is denied", async () => {
    mockPermission.mockResolvedValue("denied");
    await rescheduleAll(makePrefs(), SET_LOCATION);

    expect(mockCancelAll).toHaveBeenCalledTimes(1);
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("schedules nothing when local notifications are unsupported", async () => {
    mockSupported.mockReturnValue(false);
    await rescheduleAll(makePrefs(), SET_LOCATION);

    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("uses DATE triggers for prayer slots and DAILY for fixed-clock reminders", async () => {
    const prefs = makePrefs();
    await rescheduleAll(prefs, SET_LOCATION);

    const built = buildReminders(prefs, SET_LOCATION);
    const byId = new Map(built.map((r) => [r.id, r]));

    for (const [arg] of mockSchedule.mock.calls) {
      const { identifier, trigger } = arg as {
        identifier: string;
        trigger: { type: string };
      };
      const reminder = byId.get(identifier);
      expect(reminder).toBeDefined();
      if (!reminder) continue;
      if (reminder.repeat === "daily") {
        expect(trigger.type).toBe(TRIGGER.DAILY);
        continue;
      }
      // Imminent / just-missed DATE reminders use TIME_INTERVAL so iOS cannot
      // reject a non-positive timeIntervalSinceNow.
      expect([TRIGGER.DATE, TRIGGER.TIME_INTERVAL]).toContain(trigger.type);
    }

    expect(built.some((r) => r.repeat === "daily")).toBe(true);
    expect(built.some((r) => r.repeat === "date")).toBe(true);
  });

  it("gives date triggers an absolute fire instant", async () => {
    await rescheduleAll(makePrefs(), SET_LOCATION);

    const date = mockSchedule.mock.calls
      .map(([arg]) => (arg as { trigger: Record<string, unknown> }).trigger)
      .find((t) => t.type === TRIGGER.DATE);

    expect(date?.date).toBeInstanceOf(Date);
  });

  it("uses stable reminder ids as notification identifiers", async () => {
    const prefs = makePrefs();
    await rescheduleAll(prefs, SET_LOCATION);

    const built = buildReminders(prefs, SET_LOCATION);
    const identifiers = mockSchedule.mock.calls.map(
      ([arg]) => (arg as { identifier: string }).identifier,
    );

    expect(identifiers).toEqual(built.map((reminder) => reminder.id));
  });

  it("serializes overlapping reschedule passes so cancel and schedule do not interleave", async () => {
    const prefs = makePrefs();
    const ops: string[] = [];

    mockCancelAll.mockImplementation(async () => {
      ops.push("cancel:start");
      await new Promise((resolve) => setTimeout(resolve, 5));
      ops.push("cancel:end");
    });
    mockSchedule.mockImplementation(async () => {
      ops.push("schedule");
      return "id";
    });

    await Promise.all([rescheduleAll(prefs, SET_LOCATION), rescheduleAll(prefs, SET_LOCATION)]);

    expect(ops.indexOf("cancel:end")).toBeLessThan(ops.indexOf("schedule"));

    let openCancels = 0;
    for (const op of ops) {
      if (op === "cancel:start") openCancels += 1;
      if (op === "cancel:end") openCancels -= 1;
      expect(openCancels).toBeGreaterThanOrEqual(0);
      expect(openCancels).toBeLessThanOrEqual(1);
    }
    expect(openCancels).toBe(0);
    expect(ops.filter((op) => op === "cancel:start").length).toBe(2);
  });

  it("keeps scheduling remaining reminders when one native schedule call fails", async () => {
    const prefs = makePrefs();
    mockSchedule
      .mockRejectedValueOnce(new Error("ERR_NOTIFICATIONS_FAILED_TO_SCHEDULE: undefined reason"))
      .mockResolvedValue("id");

    await expect(rescheduleAll(prefs, SET_LOCATION)).resolves.toBeUndefined();

    expect(mockSchedule.mock.calls.length).toBeGreaterThan(1);
  });

  it("restores pending snoozes after cancel so a rebuild does not drop them", async () => {
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:fajr",
        content: {
          title: "Fajr",
          body: "Pray",
          data: { channelId: "prayer", reminderId: "prayer:fajr" },
        },
        trigger: { type: "timeInterval", seconds: 400 },
      },
      {
        identifier: "prayer:dhuhr",
        content: { title: "Dhuhr", body: "Pray", data: {} },
        trigger: { type: "timeInterval", seconds: 10 },
      },
    ] as never);

    await rescheduleAll(makePrefs(), SET_LOCATION);

    const snoozeCall = mockSchedule.mock.calls
      .map(([arg]) => arg as { identifier?: string; trigger: { seconds?: number } })
      .find((arg) => arg.identifier === "snooze:fajr");
    expect(snoozeCall?.trigger.seconds).toBe(400);
  });

  it("restores a snoozed adhan without the delivered `custom` sound marker", async () => {
    // iOS reports a scheduled custom sound back as the literal "custom" (not a
    // file name); scheduling that back made iOS look for a file called "custom".
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:prayer:fajr:2026-07-03",
        content: {
          title: "Fajr",
          body: "Pray",
          sound: "custom",
          data: { channelId: "prayerAdhan", androidChannelId: "adhan-default" },
        },
        trigger: { type: "timeInterval", seconds: 300 },
      },
    ] as never);

    await rescheduleAll(makePrefs(), SET_LOCATION);

    const restored = mockSchedule.mock.calls
      .map(([arg]) => arg as Notifications.NotificationRequestInput)
      .find((arg) => arg.identifier === "snooze:prayer:fajr:2026-07-03");
    expect(restored?.content).not.toHaveProperty("sound");
    expect(restored?.content).toMatchObject({
      categoryIdentifier: "prayer_now",
      threadIdentifier: "prayerAdhan",
    });
    expect(restored?.trigger).toMatchObject({ channelId: "adhan-default", seconds: 300 });
  });

  it("restores a stamped snooze with the time it has left, not its full interval", async () => {
    // The OS reports the snooze's original 600s; re-arming that on every
    // foreground pushed the snooze back each time and it never fired.
    const fireAtMs = Date.now() + 120_000;
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:fajr",
        content: { title: "Fajr", body: "Pray", data: { fireAtMs } },
        trigger: { type: "timeInterval", seconds: 600 },
      },
    ] as never);

    await rescheduleAll(makePrefs(), SET_LOCATION);

    const restored = mockSchedule.mock.calls
      .map(([arg]) => arg as Notifications.NotificationRequestInput)
      .find((arg) => arg.identifier === "snooze:fajr");
    const seconds = (restored?.trigger as { seconds?: number } | undefined)?.seconds;
    expect(seconds).toBeGreaterThanOrEqual(119);
    expect(seconds).toBeLessThanOrEqual(120);
    expect(restored?.content.data).toMatchObject({ fireAtMs });
  });

  it("re-arms a still-pending snooze just past its time, but drops a long-stale one", async () => {
    const now = Date.now();
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:late",
        content: { title: "Asr", body: "Pray", data: { fireAtMs: now - 5_000 } },
        trigger: { type: "timeInterval", seconds: 600 },
      },
      {
        identifier: "snooze:stale",
        content: { title: "Dhuhr", body: "Pray", data: { fireAtMs: now - 10 * 60_000 } },
        trigger: { type: "timeInterval", seconds: 600 },
      },
    ] as never);

    await rescheduleAll(makePrefs(), SET_LOCATION);

    const ids = mockSchedule.mock.calls.map(([arg]) => (arg as { identifier?: string }).identifier);
    expect(ids).toContain("snooze:late");
    expect(ids).not.toContain("snooze:stale");
    const late = mockSchedule.mock.calls
      .map(([arg]) => arg as Notifications.NotificationRequestInput)
      .find((arg) => arg.identifier === "snooze:late");
    expect((late?.trigger as { seconds?: number } | undefined)?.seconds).toBe(1);
  });

  it("stamps one-off reminders with their fire time, and leaves DAILY ones unstamped", async () => {
    await rescheduleAll(makePrefs({ morningZikr: true }), SET_LOCATION);

    const requests = mockSchedule.mock.calls.map(
      ([arg]) => arg as Notifications.NotificationRequestInput & { trigger: { type?: string } },
    );
    const oneOff = requests.find((arg) => arg.identifier?.startsWith("prayer:"));
    expect(oneOff?.content.data).toHaveProperty("fireAtMs", expect.any(Number));
    const daily = requests.find((arg) => arg.trigger.type === TRIGGER.DAILY);
    expect(daily).toBeDefined();
    expect(daily?.content.data).not.toHaveProperty("fireAtMs");
  });

  it("keeps scheduling reminders when restoring a snooze throws", async () => {
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:fajr",
        content: { title: "Fajr", body: "Pray", data: {} },
        trigger: { type: "timeInterval", seconds: 120 },
      },
    ] as never);
    mockSchedule.mockImplementation(async (arg) => {
      if ((arg as { identifier?: string }).identifier?.startsWith("snooze:")) {
        throw new Error("quota");
      }
      return "id";
    });

    await expect(rescheduleAll(makePrefs(), SET_LOCATION)).resolves.toBeUndefined();
    expect(mockSchedule.mock.calls.length).toBeGreaterThan(1);
  });

  it("does not leave the reschedule queue wedged when cancelAll fails", async () => {
    mockCancelAll.mockRejectedValueOnce(new Error("cancel failed"));

    await expect(rescheduleAll(makePrefs(), SET_LOCATION)).rejects.toThrow("cancel failed");
    await expect(rescheduleAll(makePrefs(), SET_LOCATION)).resolves.toBeUndefined();
  });
});

describe("rescheduleAll snooze restore gates (MOB-Q-18)", () => {
  const asrSnooze = {
    identifier: "snooze:prayer:asr:2026-07-03",
    content: {
      title: "Asr",
      body: "Time for Asr",
      data: { channelId: "prayer", prayerId: "asr", prayerDate: "2026-07-03" },
    },
    trigger: { type: "timeInterval", seconds: 300 },
  };

  const restored = () =>
    mockSchedule.mock.calls.some(
      ([arg]) => (arg as { identifier?: string }).identifier === asrSnooze.identifier,
    );

  beforeEach(() => {
    mockGetAll.mockResolvedValue([asrSnooze] as never);
  });

  it("restores a pending Salah snooze while reminders are on", async () => {
    await rescheduleAll(makePrefs(), SET_LOCATION);
    expect(restored()).toBe(true);
  });

  it("drops it once the master switch is turned off", async () => {
    await rescheduleAll(makePrefs({ masterEnabled: false }), SET_LOCATION);
    expect(mockCancelAll).toHaveBeenCalledTimes(1);
    expect(restored()).toBe(false);
  });

  it("drops it once notification permission is revoked", async () => {
    mockPermission.mockResolvedValue("denied");
    await rescheduleAll(makePrefs(), SET_LOCATION);
    expect(restored()).toBe(false);
  });

  it("drops it once an excused period starts", async () => {
    const prefs = { ...makePrefs(), activeExcusedReason: "hayd" } as UserPreferences;
    await rescheduleAll(prefs, SET_LOCATION);
    expect(restored()).toBe(false);
  });

  it("drops it once that Salah is marked", async () => {
    mockTracker.prayerStatus = { asr: "completed" };
    await rescheduleAll(makePrefs(), SET_LOCATION);
    expect(restored()).toBe(false);
  });

  it("keeps it when another Salah, or the same Salah on another day, is marked", async () => {
    mockTracker.prayerStatus = { dhuhr: "completed" };
    await rescheduleAll(makePrefs(), SET_LOCATION);
    expect(restored()).toBe(true);

    mockSchedule.mockClear();
    mockTracker.date = "2026-07-04";
    mockTracker.prayerStatus = { asr: "completed" };
    await rescheduleAll(makePrefs(), SET_LOCATION);
    expect(restored()).toBe(true);
  });
});

describe("cancelAll (local data wipe)", () => {
  it("runs after a reschedule pass already in flight, so nothing is re-armed after it", async () => {
    const ops: string[] = [];
    mockCancelAll.mockImplementation(async () => {
      ops.push("cancel");
    });
    mockSchedule.mockImplementation(async () => {
      ops.push("schedule");
      return "id";
    });

    await Promise.all([rescheduleAll(makePrefs(), SET_LOCATION), cancelAll()]);

    expect(ops.at(-1)).toBe("cancel");
    expect(ops.filter((op) => op === "schedule").length).toBeGreaterThan(0);
  });

  it("does nothing where local notifications are unsupported", async () => {
    mockSupported.mockReturnValue(false);
    await cancelAll();
    expect(mockCancelAll).not.toHaveBeenCalled();
  });
});

function dateReminder(over: Partial<BuiltReminder> = {}): BuiltReminder {
  return {
    id: "prayer:fajr:2026-09-03",
    fireAt: new Date("2026-09-03T11:30:00.000Z"),
    title: "Fajr",
    body: "Pray",
    channelId: "prayer",
    repeat: "date",
    route: "/tracker",
    priority: 10,
    ...over,
  };
}

describe("rescheduleAll around a reminder that just fired", () => {
  const prefs = makePrefs({ afterAzan: true });
  // Only fake the clock — the serialized reschedule queue still needs real timers.
  const fakeClock = (now: Date) =>
    jest.useFakeTimers({
      now,
      doNotFake: [
        "nextTick",
        "setImmediate",
        "clearImmediate",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "queueMicrotask",
        "hrtime",
        "performance",
      ],
    });

  /** The After-Isha-Adhan reminder of the day built at `base`. */
  function afterIshaAdhan(base: Date): BuiltReminder {
    const found = buildReminders(prefs, SET_LOCATION, base).find((r) =>
      r.id.startsWith("afterAzan:isha:"),
    );
    if (!found) throw new Error("no after-Isha-Adhan reminder");
    return found;
  }

  const scheduledIds = () =>
    mockSchedule.mock.calls.map(([arg]) => (arg as { identifier: string }).identifier);

  afterEach(() => jest.useRealTimers());

  it("tap → foreground reschedule inside the window does not schedule it a second time", async () => {
    const target = afterIshaAdhan(new Date("2026-07-03T00:30:00.000Z"));

    // Pass 1: five minutes before — armed once as a DATE trigger.
    fakeClock(new Date(target.fireAt.getTime() - 5 * 60_000));
    await rescheduleAll(prefs, SET_LOCATION);
    expect(scheduledIds().filter((id) => id === target.id)).toHaveLength(1);
    const pendingAfterPass1 = mockSchedule.mock.calls.map(([arg]) => ({
      identifier: (arg as { identifier: string }).identifier,
      content: { title: "", body: "", data: {} },
      trigger: { type: "date", value: target.fireAt.getTime() },
    }));

    // It fires; the user taps it 20 s later → the app foregrounds and reschedules.
    // The OS no longer has it pending and shows it in the tray.
    mockSchedule.mockClear();
    fakeClock(new Date(target.fireAt.getTime() + 20_000));
    mockGetAll.mockResolvedValue(
      pendingAfterPass1.filter((item) => item.identifier !== target.id) as never,
    );
    mockGetPresented.mockResolvedValue([{ request: { identifier: target.id } }] as never);
    await rescheduleAll(prefs, SET_LOCATION);

    expect(scheduledIds()).not.toContain(target.id);
  });

  it("does not re-arm a just-fired reminder the OS already delivered (no longer pending)", async () => {
    const target = afterIshaAdhan(new Date("2026-07-03T00:30:00.000Z"));
    fakeClock(new Date(target.fireAt.getTime() + 15_000));
    await rescheduleAll(prefs, SET_LOCATION);
    expect(scheduledIds()).not.toContain(target.id);
  });

  it("does not re-arm a just-fired reminder that is already in the tray", async () => {
    const target = afterIshaAdhan(new Date("2026-07-03T00:30:00.000Z"));
    fakeClock(new Date(target.fireAt.getTime() + 15_000));
    mockGetAll.mockResolvedValue([
      { identifier: target.id, content: { title: "", body: "", data: {} }, trigger: null },
    ] as never);
    mockGetPresented.mockResolvedValue([{ request: { identifier: target.id } }] as never);
    await rescheduleAll(prefs, SET_LOCATION);
    expect(scheduledIds()).not.toContain(target.id);
  });

  it("re-arms a due reminder the OS still had pending (not delivered yet)", async () => {
    const target = afterIshaAdhan(new Date("2026-07-03T00:30:00.000Z"));
    fakeClock(new Date(target.fireAt.getTime() + 15_000));
    mockGetAll.mockResolvedValue([
      { identifier: target.id, content: { title: "", body: "", data: {} }, trigger: null },
    ] as never);
    await rescheduleAll(prefs, SET_LOCATION);
    const call = mockSchedule.mock.calls
      .map(([arg]) => arg as { identifier: string; trigger: { type: string; seconds?: number } })
      .find((arg) => arg.identifier === target.id);
    expect(call?.trigger).toMatchObject({ type: TRIGGER.TIME_INTERVAL, seconds: 1 });
  });

  it("still schedules when reading presented notifications fails", async () => {
    mockGetPresented.mockRejectedValue(new Error("unsupported"));
    await expect(rescheduleAll(prefs, SET_LOCATION)).resolves.toBeUndefined();
    expect(mockSchedule).toHaveBeenCalled();
  });
});

describe("shouldArmReminder", () => {
  const empty = { pendingIds: new Set<string>(), deliveredIds: new Set<string>() };
  const now = Date.parse("2026-07-03T12:00:00.000Z");
  const base: BuiltReminder = {
    id: "prayer:asr:2026-07-03",
    fireAt: new Date(now - 10_000),
    title: "Asr",
    body: "",
    channelId: "prayer",
    repeat: "date",
    route: "/tracker",
    priority: 110,
  };

  it("arms future and daily reminders unconditionally", () => {
    expect(shouldArmReminder({ ...base, fireAt: new Date(now + 1_000) }, empty, now)).toBe(true);
    expect(shouldArmReminder({ ...base, repeat: "daily" }, empty, now)).toBe(true);
  });

  it("arms a due one-off only while still pending and not shown", () => {
    expect(shouldArmReminder(base, empty, now)).toBe(false);
    const pending = { pendingIds: new Set([base.id]), deliveredIds: new Set<string>() };
    expect(shouldArmReminder(base, pending, now)).toBe(true);
    expect(shouldArmReminder(base, { ...pending, deliveredIds: new Set([base.id]) }, now)).toBe(
      false,
    );
  });
});

describe("osTriggerForReminder", () => {
  const nowMs = Date.parse("2026-09-03T11:02:05.000Z");

  describe("precise Adhan timing on Android (alarm-clock delivery)", () => {
    usePlatform({ OS: "android" });

    it("adds alarmClock delivery to Adhan-channel DATE triggers on the style channel", () => {
      const reminder = dateReminder({
        fireAt: new Date(nowMs + 60_000),
        channelId: "prayerAdhan",
        androidChannelId: "adhan-medina",
      });
      expect(osTriggerForReminder(reminder, nowMs, { preciseAdhan: true })).toEqual({
        type: TRIGGER.DATE,
        date: reminder.fireAt,
        channelId: "adhan-medina",
        delivery: "alarmClock",
      });
    });

    it("maps a logical Adhan reminder without an override to the active style channel", () => {
      const reminder = dateReminder({ fireAt: new Date(nowMs + 60_000), channelId: "prayerAdhan" });
      expect(osTriggerForReminder(reminder, nowMs)).toMatchObject({ channelId: "adhan-default" });
    });

    it("leaves other channels and the default setting on best-effort delivery", () => {
      const adhan = dateReminder({ fireAt: new Date(nowMs + 60_000), channelId: "prayerAdhan" });
      const zikr = dateReminder({ fireAt: new Date(nowMs + 60_000), channelId: "zikr" });
      expect(osTriggerForReminder(adhan, nowMs)).not.toHaveProperty("delivery");
      expect(osTriggerForReminder(zikr, nowMs, { preciseAdhan: true })).not.toHaveProperty(
        "delivery",
      );
    });
  });

  describe("precise Adhan timing on iOS", () => {
    usePlatform({ OS: "ios" });

    it("never sets alarmClock delivery", () => {
      const reminder = dateReminder({ fireAt: new Date(nowMs + 60_000), channelId: "prayerAdhan" });
      expect(osTriggerForReminder(reminder, nowMs, { preciseAdhan: true })).not.toHaveProperty(
        "delivery",
      );
    });
  });

  it("uses a DATE trigger when the fire time is safely in the future", () => {
    const reminder = dateReminder({ fireAt: new Date(nowMs + 60_000) });
    expect(osTriggerForReminder(reminder, nowMs)).toEqual({
      type: TRIGGER.DATE,
      date: reminder.fireAt,
      channelId: "prayer",
    });
  });

  it("uses a 1s TIME_INTERVAL when the fire time is in the just-missed window", () => {
    const reminder = dateReminder({ fireAt: new Date(nowMs - 30_000) });
    expect(osTriggerForReminder(reminder, nowMs)).toEqual({
      type: TRIGGER.TIME_INTERVAL,
      seconds: 1,
      channelId: "prayer",
      repeats: false,
    });
  });

  it("uses a 1s TIME_INTERVAL when the fire time is inside the DATE truncation lead", () => {
    const reminder = dateReminder({ fireAt: new Date(nowMs + 500) });
    expect(osTriggerForReminder(reminder, nowMs)?.type).toBe(TRIGGER.TIME_INTERVAL);
  });

  it("skips DATE reminders more than a minute in the past", () => {
    const reminder = dateReminder({ fireAt: new Date(nowMs - 90_000) });
    expect(osTriggerForReminder(reminder, nowMs)).toBeNull();
  });

  it("skips invalid fire times", () => {
    expect(osTriggerForReminder(dateReminder({ fireAt: new Date(Number.NaN) }), nowMs)).toBeNull();
  });

  it("uses a DAILY trigger at the local hour and minute", () => {
    const fireAt = new Date(nowMs);
    fireAt.setHours(7, 0, 0, 0);
    const reminder = dateReminder({
      id: "morningZikr",
      fireAt,
      repeat: "daily",
      channelId: "zikr",
    });
    expect(osTriggerForReminder(reminder, nowMs)).toEqual({
      type: TRIGGER.DAILY,
      hour: 7,
      minute: 0,
      channelId: "zikr",
    });
  });
});

describe("snoozeNotification", () => {
  function response(over: Record<string, unknown> = {}) {
    return {
      actionIdentifier: "snooze",
      notification: {
        request: {
          content: {
            title: "Fajr time",
            body: "It's time to pray.",
            data: { channelId: "prayer" },
            ...over,
          },
        },
      },
    } as unknown as Parameters<typeof snoozeNotification>[0];
  }

  it("re-fires with a ~600s TIME_INTERVAL trigger", async () => {
    await snoozeNotification(response());

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    const arg = mockSchedule.mock.calls[0]?.[0] as {
      trigger: { type: string; seconds: number; repeats: boolean; channelId: string };
    };
    expect(arg.trigger.type).toBe(TRIGGER.TIME_INTERVAL);
    expect(arg.trigger.seconds).toBe(600);
    expect(arg.trigger.repeats).toBe(false);
    expect(arg.trigger.channelId).toBe("prayer");
  });

  it("falls back to the prayer channel when the notification carries no channel", async () => {
    await snoozeNotification(response({ data: {} }));

    const arg = mockSchedule.mock.calls[0]?.[0] as { trigger: { channelId: string } };
    expect(arg.trigger.channelId).toBe("prayer");
  });

  it("stamps the snooze's absolute fire time, replacing the source reminder's", async () => {
    const before = Date.now();
    await snoozeNotification(response({ data: { channelId: "prayer", fireAtMs: 1 } }));

    const arg = mockSchedule.mock.calls[0]?.[0] as Notifications.NotificationRequestInput;
    const fireAtMs = (arg.content.data as { fireAtMs: number }).fireAtMs;
    expect(fireAtMs).toBeGreaterThanOrEqual(before + 600_000);
    expect(fireAtMs).toBeLessThanOrEqual(Date.now() + 600_000);
  });

  it("waits for a reschedule pass in flight, so that pass's cancel can't drop it", async () => {
    let releaseRead: (value: never) => void = () => {};
    const pendingRead = new Promise<never>((resolve) => {
      releaseRead = resolve;
    });
    mockGetAll.mockImplementationOnce(() => pendingRead);
    const pass = rescheduleAll(makePrefs(), SET_LOCATION);
    const snooze = snoozeNotification(response());
    // Let the pass reach its (blocked) pending-state read before releasing it.
    for (let i = 0; i < 20 && mockGetAll.mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    releaseRead([] as never);
    await Promise.all([pass, snooze]);

    const snoozeIndex = mockSchedule.mock.calls.findIndex(([arg]) =>
      (arg as { identifier?: string }).identifier?.startsWith("snooze:"),
    );
    expect(snoozeIndex).toBeGreaterThanOrEqual(0);
    expect(mockSchedule.mock.invocationCallOrder[snoozeIndex]).toBeGreaterThan(
      mockCancelAll.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });
});

describe("configureNotifications", () => {
  it("registers Mark before Snooze on the prayer-time-now category", async () => {
    const mockCategory = Notifications.setNotificationCategoryAsync as jest.MockedFunction<
      typeof Notifications.setNotificationCategoryAsync
    >;
    await configureNotifications();
    expect(mockCategory).toHaveBeenCalled();
    expect(mockCategory.mock.calls[0]?.[0]).toBe("prayer_now");
    const actions = mockCategory.mock.calls[0]?.[1] as { identifier: string }[];
    expect(actions?.[0]?.identifier).toBe(MARK_ACTION_IDENTIFIER);
    expect(actions?.[1]?.identifier).toBe("snooze");
  });
});

describe("Mark prayed while App Lock is on (MOB-SEC-15)", () => {
  const mockCategory = Notifications.setNotificationCategoryAsync as jest.Mock;
  const markOptions = () => {
    const actions = mockCategory.mock.calls.at(-1)?.[1] as {
      identifier: string;
      options: Record<string, unknown>;
    }[];
    return {
      mark: actions.find((a) => a.identifier === MARK_ACTION_IDENTIFIER)?.options,
      snooze: actions.find((a) => a.identifier === "snooze")?.options,
    };
  };
  afterEach(() => setReminderMarkActionOpensApp(false));

  it("re-registers the category so Mark opens the app (and asks for the device unlock on iOS)", async () => {
    mockCategory.mockClear();
    await setReminderMarkActionOpensApp(true);
    expect(mockCategory).toHaveBeenCalledTimes(1);
    expect(markOptions()).toEqual({
      mark: { opensAppToForeground: true, isAuthenticationRequired: true },
      snooze: { opensAppToForeground: false },
    });
  });

  it("keeps the choice across a locale re-registration, and turns it back off", async () => {
    await setReminderMarkActionOpensApp(true);
    await configureNotifications();
    expect(markOptions().mark).toEqual({
      opensAppToForeground: true,
      isAuthenticationRequired: true,
    });
    mockCategory.mockClear();
    await setReminderMarkActionOpensApp(false);
    expect(markOptions().mark).toEqual({ opensAppToForeground: false });
  });

  it("does nothing when the state didn't change", async () => {
    mockCategory.mockClear();
    await setReminderMarkActionOpensApp(false);
    expect(mockCategory).not.toHaveBeenCalled();
  });
});

describe("prayer-time-now category wiring", () => {
  it("attaches Mark+Snooze category only to fard prayer-time reminders", async () => {
    const prefs = makePrefs();
    await rescheduleAll(prefs, SET_LOCATION);

    const scheduled = mockSchedule.mock.calls.map(
      (call) =>
        call[0] as { content: { categoryIdentifier?: string; data?: { prayerId?: string } } },
    );
    const withPrayerId = scheduled.filter((s) => s.content.data?.prayerId);
    const withoutPrayerId = scheduled.filter((s) => !s.content.data?.prayerId);

    expect(withPrayerId.length).toBeGreaterThan(0);
    for (const item of withPrayerId) {
      expect(item.content.categoryIdentifier).toBe("prayer_now");
    }
    for (const item of withoutPrayerId) {
      expect(item.content.categoryIdentifier).toBeUndefined();
    }
  });
});

describe("markFromNotification", () => {
  const mockEnqueue = nativeEnqueueCommand as jest.MockedFunction<typeof nativeEnqueueCommand>;

  function response(data: Record<string, unknown>) {
    return {
      actionIdentifier: MARK_ACTION_IDENTIFIER,
      notification: {
        request: {
          content: { title: "Fajr", body: "Pray", data },
        },
      },
    } as unknown as Parameters<typeof markFromNotification>[0];
  }

  beforeEach(() => {
    mockEnqueue.mockClear();
  });

  it("enqueues mark-prayer when prayerId and date are present", async () => {
    await markFromNotification(response({ prayerId: "fajr", prayerDate: "2026-07-20" }));
    expect(mockEnqueue).toHaveBeenCalledWith({
      type: "mark-prayer",
      prayerId: "fajr",
      date: "2026-07-20",
      source: "notification",
    });
  });

  it("falls back to mark-current-obligatory without prayer metadata", async () => {
    await markFromNotification(response({}));
    expect(mockEnqueue).toHaveBeenCalledWith({
      type: "mark-current-obligatory",
      source: "notification",
    });
  });
});

describe("configureNotifications on Android", () => {
  usePlatform({ OS: "android" });

  it("creates every channel, giving the style's Adhan channel its sound at high importance", async () => {
    const setChannel = Notifications.setNotificationChannelAsync as jest.Mock;
    setChannel.mockClear();
    await configureNotifications();
    expect(setChannel).toHaveBeenCalledWith(
      "adhan-default",
      expect.objectContaining({ importance: 4, sound: "adhan_default.wav" }),
    );
    expect(setChannel).not.toHaveBeenCalledWith("prayerAdhan", expect.anything());
    expect(setChannel).toHaveBeenCalledWith(
      "zikr",
      expect.not.objectContaining({ sound: expect.anything() }),
    );
  });
});

describe("configureNotifications when unsupported", () => {
  it("does nothing", async () => {
    mockSupported.mockReturnValue(false);
    const setHandler = Notifications.setNotificationHandler as jest.Mock;
    setHandler.mockClear();
    await configureNotifications();
    expect(setHandler).not.toHaveBeenCalled();
  });
});

describe("getPermissionStatus", () => {
  it("reports the OS permission state", async () => {
    mockPermission.mockResolvedValue("denied");
    await expect(getPermissionStatus()).resolves.toBe("denied");
  });
});

describe("listScheduled", () => {
  const scheduled = (identifier: string, trigger: unknown, title: string | null, body = "b") => ({
    identifier,
    trigger,
    content: { title, body, data: { route: `/r/${identifier}` } },
  });

  it("lists pending OS notifications soonest first, de-duplicated by text", async () => {
    const soon = Date.now() + 60 * 60_000;
    mockGetAll.mockResolvedValue([
      scheduled("late", { type: "date", value: soon + 60_000 }, "Asr"),
      scheduled("early", { type: "date", value: soon }, "Dhuhr"),
      scheduled("dupe", { type: "date", value: soon + 120_000 }, "Dhuhr"),
      scheduled("untitled", { type: "date", value: soon + 180_000 }, null, "x"),
      scheduled("unparseable", null, "Bad"),
    ] as never);

    const rows = await listScheduled(makePrefs(), SET_LOCATION);

    expect(rows.map((r) => r.id)).toEqual(["early", "late", "untitled"]);
    expect(rows[0]).toMatchObject({ title: "Dhuhr", route: "/r/early", time: expect.any(String) });
    expect(rows[2]?.title).toEqual(expect.any(String));
  });

  it("shows a stamped fire time instead of the iOS interval trigger's original seconds", async () => {
    // Expo arms iOS DATE triggers as time-interval triggers that read back with the
    // seconds they were scheduled with — `now + seconds` drifts later every read.
    const fireAtMs = Date.now() + 30 * 60_000;
    mockGetAll.mockResolvedValue([
      {
        identifier: "prayer:asr:2026-07-03",
        trigger: { type: "timeInterval", seconds: 5 * 60 * 60 },
        content: { title: "Asr", body: "b", data: { fireAtMs } },
      },
    ] as never);

    const rows = await listScheduled(makePrefs(), SET_LOCATION);

    expect(rows[0]?.fireAt).toBe(new Date(fireAtMs).toISOString());
  });

  it("falls back to built reminders when nothing parseable is pending", async () => {
    mockGetAll.mockResolvedValue([scheduled("bad", null, "Bad")] as never);
    const rows = await listScheduled(makePrefs(), SET_LOCATION);
    expect(rows.length).toBeGreaterThan(0);
  });

  it("falls back to built reminders when the OS queue is empty", async () => {
    const rows = await listScheduled(makePrefs(), SET_LOCATION);
    expect(rows.length).toBeGreaterThan(0);
  });

  it("builds the list itself where local notifications are unsupported", async () => {
    mockSupported.mockReturnValue(false);
    const rows = await listScheduled(makePrefs(), SET_LOCATION);
    expect(rows.length).toBeGreaterThan(0);
    expect(mockGetAll).not.toHaveBeenCalled();
  });

  it.each([
    ["the OS queue is empty", () => {}],
    [
      "nothing parseable is pending",
      () =>
        mockGetAll.mockResolvedValue([{ identifier: "x", trigger: null, content: {} }] as never),
    ],
    ["local notifications are unsupported", () => mockSupported.mockReturnValue(false)],
  ])("returns nothing with reminders switched off when %s", async (_label, arrange) => {
    arrange();
    await expect(listScheduled(makePrefs({ masterEnabled: false }), SET_LOCATION)).resolves.toEqual(
      [],
    );
  });
});

describe("syncAdhanChannel on Android (B2)", () => {
  usePlatform({ OS: "android" });
  const setChannel = Notifications.setNotificationChannelAsync as jest.Mock;
  const getChannels = Notifications.getNotificationChannelsAsync as jest.Mock;
  const deleteChannel = Notifications.deleteNotificationChannelAsync as jest.Mock;

  beforeEach(() => {
    setChannel.mockClear();
    deleteChannel.mockClear();
  });

  it("creates the selected style's channel and deletes stale adhan channels", async () => {
    getChannels.mockResolvedValueOnce([
      { id: "prayerAdhan" },
      { id: "adhan-default" },
      { id: "adhan-medina" },
      { id: "zikr" },
    ]);
    await syncAdhanChannel("medina");
    expect(setChannel).toHaveBeenCalledWith(
      "adhan-medina",
      expect.objectContaining({ importance: 4, sound: "adhan_medina.wav" }),
    );
    expect(deleteChannel.mock.calls.map(([id]) => id).sort()).toEqual([
      "adhan-default",
      "prayerAdhan",
    ]);
  });

  it("switching style re-arms adhan reminders on the new style's channel", async () => {
    const prefs = buildUserPreferences({
      adhanStyleId: "mishary",
      notificationPrefs: buildNotificationPreferences({ playAdhanOnPrayer: true }),
    });
    await rescheduleAll(prefs, SET_LOCATION);

    expect(setChannel).toHaveBeenCalledWith("adhan-mishary", expect.anything());
    const adhanCalls = mockSchedule.mock.calls
      .map(([arg]) => arg as { content: { sound?: string }; trigger: { channelId?: string } })
      .filter((arg) => arg.content.sound);
    expect(adhanCalls.length).toBeGreaterThan(0);
    for (const call of adhanCalls) {
      expect(call.trigger.channelId).toBe("adhan-mishary");
      expect(call.content.sound).toBe("adhan_mishary.wav");
    }
  });
});
