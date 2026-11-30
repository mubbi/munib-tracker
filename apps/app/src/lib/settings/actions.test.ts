import { requestNotificationPermission } from "@/lib/notifications/permissions";
import {
  registerExpoPushTokenWithApi,
  registerWebPushSubscriptionWithApi,
} from "@/lib/notifications/register-push-token";
import { rescheduleReminders } from "@/lib/notifications/reschedule";
import { clearRecentSearches } from "@/lib/search-history";
import { clearDuaRecents } from "@/stores/dua-recents-store";
import { preferencesStore } from "@/stores/preferences-store";
import { toursStore } from "@/stores/tours-store";
import {
  mockNotificationsOs,
  resetSwitchableNotificationsPlatformMock,
} from "@/test-support/mocks/notifications-platform";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import {
  clearDeviceHistory,
  disableNotifications,
  enableNotifications,
  resetTourHints,
} from "./actions";

jest.mock(
  "@/lib/notifications/platform",
  () => require("@/test-support/mocks/notifications-platform").switchableNotificationsPlatformMock,
);
jest.mock("@/lib/notifications/permissions", () => ({
  requestNotificationPermission: jest.fn(),
}));
jest.mock("@/lib/notifications/register-push-token", () => ({
  registerExpoPushTokenWithApi: jest.fn(async () => undefined),
  registerWebPushSubscriptionWithApi: jest.fn(async () => undefined),
}));
jest.mock("@/lib/notifications/reschedule", () => ({
  rescheduleReminders: jest.fn(async () => undefined),
}));
jest.mock("@/lib/search-history", () => ({ clearRecentSearches: jest.fn(async () => undefined) }));
jest.mock("@/stores/dua-recents-store", () => ({
  clearDuaRecents: jest.fn(async () => undefined),
}));

const requestPermission = requestNotificationPermission as jest.Mock;
const masterEnabled = () => preferencesStore.getState().prefs.notificationPrefs.masterEnabled;

beforeEach(async () => {
  jest.clearAllMocks();
  resetSwitchableNotificationsPlatformMock();
  await setPreferences();
});
afterEach(resetPreferences);

describe("enableNotifications", () => {
  it("is unsupported on TV and never prompts", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await expect(enableNotifications()).resolves.toEqual({
        granted: false,
        reason: "unsupported",
      });
    } finally {
      restore();
    }
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("returns the denial and leaves the master switch alone", async () => {
    const webPermissionRequest = Promise.resolve("denied" as const);
    requestPermission.mockResolvedValue({ granted: false, reason: "denied" });
    await expect(
      enableNotifications({ webPermissionRequest: webPermissionRequest as never }),
    ).resolves.toEqual({ granted: false, reason: "denied" });
    expect(requestPermission).toHaveBeenCalledWith({ webPermissionRequest });
    expect(rescheduleReminders).not.toHaveBeenCalled();
  });

  it("asks for permission, turns reminders on and reschedules (no token without a session)", async () => {
    await setPreferences({
      notificationPrefs: {
        ...preferencesStore.getState().prefs.notificationPrefs,
        masterEnabled: false,
      },
    });
    requestPermission.mockResolvedValue({ granted: true });
    await expect(enableNotifications()).resolves.toEqual({ granted: true });
    expect(masterEnabled()).toBe(true);
    expect(rescheduleReminders).toHaveBeenCalledTimes(1);
    expect(registerExpoPushTokenWithApi).not.toHaveBeenCalled();
    expect(registerWebPushSubscriptionWithApi).not.toHaveBeenCalled();
  });

  it("skips the prompt when permission was already granted and registers the native token", async () => {
    await enableNotifications({ permissionGranted: true, accessToken: "tok" });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(registerExpoPushTokenWithApi).toHaveBeenCalledWith("tok");
    expect(registerWebPushSubscriptionWithApi).not.toHaveBeenCalled();
  });

  it("registers a Web Push subscription on web", async () => {
    mockNotificationsOs.current = "web";
    await enableNotifications({ permissionGranted: true, accessToken: "tok" });
    expect(registerWebPushSubscriptionWithApi).toHaveBeenCalledWith("tok");
    expect(registerExpoPushTokenWithApi).not.toHaveBeenCalled();
  });

  it("treats a null access token as signed out", async () => {
    await enableNotifications({ permissionGranted: true, accessToken: null });
    expect(registerExpoPushTokenWithApi).not.toHaveBeenCalled();
  });
});

describe("other settings actions", () => {
  it("disableNotifications turns the master switch off and reschedules", async () => {
    await disableNotifications();
    expect(masterEnabled()).toBe(false);
    expect(rescheduleReminders).toHaveBeenCalledTimes(1);
  });

  it("clearDeviceHistory clears recent duas and recent searches", async () => {
    await clearDeviceHistory();
    expect(clearDuaRecents).toHaveBeenCalledTimes(1);
    expect(clearRecentSearches).toHaveBeenCalledTimes(1);
  });

  it("resetTourHints lets every feature tour run again", async () => {
    await toursStore.getState().markSeen("home");
    expect(toursStore.getState().seen).toEqual(["home"]);
    await resetTourHints();
    expect(toursStore.getState().seen).toEqual([]);
  });
});
