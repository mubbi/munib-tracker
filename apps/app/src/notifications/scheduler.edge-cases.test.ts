import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";
import { usePlatform } from "@/test-support/platform";

const SET_LOCATION: StoredLocation = {
  ...DEFAULT_LOCATION,
  source: "device",
  updatedAt: "2026-07-01T00:00:00.000Z",
};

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

jest.mock("@/lib/notifications/reminder-options", () => ({
  collectReminderOptions: jest.fn(async () => ({})),
}));

jest.mock("@/lib/notifications/build-reminders", () => {
  const actual = jest.requireActual("@/lib/notifications/build-reminders");
  return { ...actual, buildReminders: jest.fn(actual.buildReminders) };
});

jest.mock("@/lib/external-commands/native-bridge", () => ({
  nativeEnqueueCommand: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("@/lib/sentry", () => ({
  ...jest.requireActual("@/lib/sentry"),
  captureAppException: jest.fn(),
}));

import * as Notifications from "expo-notifications";

import { nativeEnqueueCommand } from "@/lib/external-commands/native-bridge";
import { buildReminders } from "@/lib/notifications/build-reminders";
import { isLocalNotificationSupported } from "@/lib/notifications/platform";
import { captureAppException } from "@/lib/sentry";

import {
  cancelAll,
  configureNotifications,
  listScheduled,
  markFromNotification,
  osTriggerForReminder,
  rescheduleAll,
  shouldArmReminder,
  snoozeNotification,
  syncAdhanChannel,
} from "./scheduler";

const mockSchedule = Notifications.scheduleNotificationAsync as jest.Mock;
const mockCancelAll = Notifications.cancelAllScheduledNotificationsAsync as jest.Mock;
const mockGetAll = Notifications.getAllScheduledNotificationsAsync as jest.Mock;
const mockGetPresented = Notifications.getPresentedNotificationsAsync as jest.Mock;
const mockSetChannel = Notifications.setNotificationChannelAsync as jest.Mock;
const mockGetChannels = Notifications.getNotificationChannelsAsync as jest.Mock;
const mockSupported = isLocalNotificationSupported as jest.Mock;
const mockBuild = buildReminders as jest.Mock;
const mockCapture = captureAppException as jest.Mock;
const mockEnqueue = nativeEnqueueCommand as jest.Mock;

const prefs = () => buildUserPreferences({ notificationPrefs: buildNotificationPreferences() });

function reminder(over: Partial<BuiltReminder> = {}): BuiltReminder {
  return {
    id: "custom:1",
    fireAt: new Date(Date.now() + 60 * 60_000),
    title: "Title",
    body: "Body",
    channelId: "zikr",
    repeat: "date",
    route: "/",
    ...over,
  } as BuiltReminder;
}

const scheduledInputs = () =>
  mockSchedule.mock.calls.map(([arg]) => arg as Notifications.NotificationRequestInput);

beforeEach(() => {
  jest.clearAllMocks();
  mockSchedule.mockResolvedValue("id");
  mockCancelAll.mockResolvedValue(undefined);
  mockGetAll.mockResolvedValue([]);
  mockGetPresented.mockResolvedValue([]);
  mockSetChannel.mockResolvedValue(undefined);
  mockGetChannels.mockResolvedValue([]);
  mockSupported.mockReturnValue(true);
});

describe("configureNotifications", () => {
  it("installs a foreground handler that shows the banner and list with sound, no badge", async () => {
    await configureNotifications();
    const handler = (Notifications.setNotificationHandler as jest.Mock).mock.calls[0]?.[0] as {
      handleNotification: () => Promise<unknown>;
    };
    await expect(handler.handleNotification()).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  });
});

describe("syncAdhanChannel on Android", () => {
  usePlatform({ OS: "android" });

  it("skips the channel work when the same style and locale were already synced", async () => {
    await syncAdhanChannel("medina");
    await syncAdhanChannel("medina");
    expect(mockSetChannel.mock.calls.filter(([id]) => id === "adhan-medina")).toHaveLength(1);
  });

  it("reports (and survives) a failure listing the old channels", async () => {
    const failure = new Error("channels unavailable");
    mockGetChannels.mockRejectedValueOnce(failure);
    await expect(syncAdhanChannel("mishary")).resolves.toBeUndefined();
    expect(mockCapture).toHaveBeenCalledWith(failure, {
      tags: { area: "notifications", phase: "adhan-channel" },
    });
    // The failed listing still counts as synced: no second attempt for the same key.
    await syncAdhanChannel("mishary");
    expect(mockSetChannel.mock.calls.filter(([id]) => id === "adhan-mishary")).toHaveLength(1);
  });

  it("a channel creation failure is reported by rescheduleAll, which still arms reminders", async () => {
    const failure = new Error("channel create failed");
    mockSetChannel.mockRejectedValueOnce(failure);
    mockBuild.mockReturnValueOnce([reminder()]);
    await rescheduleAll(
      buildUserPreferences({
        adhanStyleId: "makkah-muezzin",
        notificationPrefs: buildNotificationPreferences(),
      }),
      SET_LOCATION,
    );
    expect(mockCapture).toHaveBeenCalledWith(failure, {
      tags: { area: "notifications", phase: "adhan-channel" },
    });
    expect(scheduledInputs().map((r) => r.identifier)).toEqual(["custom:1"]);
  });
});

describe("rescheduleAll edge cases", () => {
  it("drops pending snoozes that are unparseable or already due", async () => {
    mockGetAll.mockResolvedValue([
      {
        identifier: "snooze:a",
        content: { title: "A", body: "a", data: {} },
        trigger: null,
      },
      {
        identifier: "snooze:b",
        content: { title: "B", body: "b", data: {} },
        trigger: { type: "date", value: Date.now() - 5 * 60_000 },
      },
      {
        identifier: "snooze:c",
        content: { title: null, body: null },
        trigger: { type: "timeInterval", seconds: 90 },
      },
    ]);
    mockBuild.mockReturnValueOnce([]);
    await rescheduleAll(prefs(), SET_LOCATION);
    const inputs = scheduledInputs();
    expect(inputs.map((r) => r.identifier)).toEqual(["snooze:c"]);
    // A snooze without text or data falls back to the default title, an empty body and the prayer channel.
    expect(inputs[0]?.content).toEqual({
      title: expect.any(String),
      body: "",
      categoryIdentifier: "prayer_now",
      // The restored snooze carries its absolute fire time (the OS can't report it).
      data: { fireAtMs: expect.any(Number) },
    });
    expect(inputs[0]?.content.title).not.toBe("");
    expect(inputs[0]?.trigger).toMatchObject({ seconds: 90, channelId: "prayer" });
  });

  it("treats a null presented list as nothing delivered", async () => {
    mockGetPresented.mockResolvedValue(null);
    const due = reminder({ id: "due:1", fireAt: new Date(Date.now() - 10_000) });
    mockGetAll.mockResolvedValue([
      { identifier: "due:1", content: { title: "t", body: "b", data: {} }, trigger: null },
    ]);
    mockBuild.mockReturnValueOnce([due]);
    await rescheduleAll(prefs(), SET_LOCATION);
    expect(scheduledInputs().map((r) => r.identifier)).toEqual(["due:1"]);
  });

  it("skips a still-pending reminder the OS would reject (past the just-missed window)", async () => {
    const stale = reminder({ id: "stale:1", fireAt: new Date(Date.now() - 10 * 60_000) });
    mockGetAll.mockResolvedValue([
      { identifier: "stale:1", content: { title: "t", body: "b", data: {} }, trigger: null },
    ]);
    mockBuild.mockReturnValueOnce([stale, reminder({ id: "ok:1" })]);
    await rescheduleAll(prefs(), SET_LOCATION);
    expect(scheduledInputs().map((r) => r.identifier)).toEqual(["ok:1"]);
  });

  it("reports a failed schedule with the reminder's id, repeat and fire time", async () => {
    const fireAt = new Date(Date.now() + 3 * 60 * 60_000);
    const failure = new Error("rejected");
    mockSchedule.mockRejectedValueOnce(failure);
    mockBuild.mockReturnValueOnce([reminder({ id: "x:1", fireAt })]);
    await rescheduleAll(prefs(), SET_LOCATION);
    expect(mockCapture).toHaveBeenCalledWith(failure, {
      tags: { area: "notifications", phase: "schedule" },
      extra: { reminderId: "x:1", repeat: "date", fireAt: fireAt.toISOString() },
    });
  });
});

describe("cancelAll", () => {
  it("does not cancel when notifications became unsupported while it was queued", async () => {
    let releaseBuild: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseBuild = resolve;
    });
    mockGetAll.mockImplementationOnce(async () => {
      await gate;
      return [];
    });
    mockBuild.mockReturnValueOnce([]);
    const pass = rescheduleAll(prefs(), SET_LOCATION);
    const cancel = cancelAll();
    // The in-flight pass loses support before its own cancel and before the queued one.
    mockSupported.mockReturnValue(false);
    releaseBuild();
    await pass;
    await cancel;
    expect(mockCancelAll).not.toHaveBeenCalled();
  });
});

describe("default clock arguments", () => {
  it("shouldArmReminder uses the real clock by default", () => {
    const state = { pendingIds: new Set<string>(), deliveredIds: new Set<string>() };
    expect(shouldArmReminder(reminder(), state)).toBe(true);
    expect(shouldArmReminder(reminder({ fireAt: new Date(Date.now() - 1_000) }), state)).toBe(
      false,
    );
  });

  it("osTriggerForReminder uses the real clock by default", () => {
    const fireAt = new Date(Date.now() + 60 * 60_000);
    expect(osTriggerForReminder(reminder({ fireAt }))).toEqual({
      type: "date",
      date: fireAt,
      channelId: "zikr",
    });
  });
});

describe("snoozeNotification / markFromNotification", () => {
  const response = (content: Record<string, unknown>) =>
    ({
      actionIdentifier: "snooze",
      notification: { request: { content } },
    }) as unknown as Parameters<typeof snoozeNotification>[0];

  it("snoozes a notification without data under the generic prayer id", async () => {
    await snoozeNotification(response({ title: null, body: null }));
    expect(scheduledInputs()).toEqual([
      expect.objectContaining({
        identifier: "snooze:prayer",
        content: expect.objectContaining({ body: "", data: { fireAtMs: expect.any(Number) } }),
      }),
    ]);
  });

  it("snoozes under the prayer id when there is no reminder id", async () => {
    await snoozeNotification(response({ title: "t", body: "b", data: { prayerId: "asr" } }));
    expect(scheduledInputs()[0]?.identifier).toBe("snooze:asr");
  });

  it("does nothing where local notifications are unsupported", async () => {
    mockSupported.mockReturnValue(false);
    await snoozeNotification(response({ title: "t", body: "b", data: {} }));
    await markFromNotification(response({ title: "t", body: "b", data: {} }));
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
});

describe("listScheduled", () => {
  it("skips out-of-range fire times and fills a missing body with an empty string", async () => {
    const soon = Date.now() + 60 * 60_000;
    mockGetAll.mockResolvedValue([
      { identifier: "far", trigger: { type: "date", value: 9e15 }, content: { title: "Far" } },
      {
        identifier: "ok",
        trigger: { type: "date", value: soon },
        content: { title: "Ok", body: null },
      },
    ]);
    const rows = await listScheduled(prefs(), SET_LOCATION);
    expect(rows).toEqual([
      expect.objectContaining({ id: "ok", title: "Ok", body: "", route: undefined }),
    ]);
  });
});
