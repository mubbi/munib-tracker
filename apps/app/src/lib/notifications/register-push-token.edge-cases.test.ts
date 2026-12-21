import * as Notifications from "expo-notifications";

import { SessionStore } from "@/auth/session-store";
import { IPHONE_SAFARI_UA, installBrowser } from "@/test-support/browser";
import { mockApiFetch } from "@/test-support/mocks/api-client";
import { mockExpoConstants, resetExpoConstantsMock } from "@/test-support/mocks/expo-constants";
import {
  mockNotificationsOs,
  resetSwitchableNotificationsPlatformMock,
} from "@/test-support/mocks/notifications-platform";
import { usePlatform } from "@/test-support/platform";

import {
  canRegisterWebPushToken,
  getExpoPushToken,
  registerExpoPushTokenWithApi,
  registerWebPushSubscriptionWithApi,
  SERVICE_WORKER_READY_TIMEOUT_MS,
  unregisterPushTokenWithApi,
  unsubscribeWebPushSubscription,
} from "./register-push-token";

jest.mock(
  "@/lib/notifications/platform",
  () => require("@/test-support/mocks/notifications-platform").switchableNotificationsPlatformMock,
);
jest.mock("expo-constants", () => require("@/test-support/mocks/expo-constants").expoConstantsMock);
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: "ExponentPushToken[edge]" })),
}));

const mockUpsertPushToken = jest.fn(async () => undefined);
const mockDeviceTimeZone = jest.fn((): string | undefined => undefined);
jest.mock("@/lib/notifications-api", () => ({
  upsertPushToken: (...args: unknown[]) => mockUpsertPushToken(...(args as [])),
  removePushToken: jest.fn(async () => undefined),
  deviceTimeZone: () => mockDeviceTimeZone(),
}));
jest.mock(
  "@munib-tracker/api-client",
  () => require("@/test-support/mocks/api-client").apiClientMock,
);

const mockGetPermissions = Notifications.getPermissionsAsync as jest.Mock;
const mockGetToken = Notifications.getExpoPushTokenAsync as jest.Mock;

const SUBSCRIPTION = {
  endpoint: "https://push.example/edge",
  expirationTime: 123,
  keys: { p256dh: "p256", auth: "auth" },
};

beforeEach(async () => {
  resetSwitchableNotificationsPlatformMock();
  resetExpoConstantsMock();
  mockUpsertPushToken.mockClear();
  mockDeviceTimeZone.mockReset().mockReturnValue(undefined);
  mockGetPermissions.mockClear();
  mockGetToken.mockReset().mockResolvedValue({ data: "ExponentPushToken[edge]" });
  mockApiFetch.mockReset().mockResolvedValue({ publicKey: "BPublicKey_-" });
  jest.spyOn(SessionStore, "getDeviceId").mockResolvedValue("device-1");
  jest.spyOn(SessionStore, "get").mockResolvedValue(null);
  await unregisterPushTokenWithApi(undefined);
});

afterEach(() => jest.restoreAllMocks());

describe("getExpoPushToken", () => {
  it("is null until notifications are granted", async () => {
    mockGetPermissions.mockResolvedValueOnce({ status: "denied" });
    await expect(getExpoPushToken()).resolves.toBeNull();
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  it("passes the EAS project id when the build has one", async () => {
    mockExpoConstants.easConfig = { projectId: "proj-1" };
    await expect(getExpoPushToken()).resolves.toBe("ExponentPushToken[edge]");
    expect(mockGetToken).toHaveBeenCalledWith({ projectId: "proj-1" });
  });

  it("reads the project id from the app config extra", async () => {
    mockExpoConstants.expoConfig = { extra: { eas: { projectId: "proj-2" } } };
    await getExpoPushToken();
    expect(mockGetToken).toHaveBeenCalledWith({ projectId: "proj-2" });
  });

  it("asks without a project id when none is configured", async () => {
    await getExpoPushToken();
    expect(mockGetToken).toHaveBeenCalledWith();
  });

  it("is null for a blank token", async () => {
    mockGetToken.mockResolvedValueOnce({ data: "   " });
    await expect(getExpoPushToken()).resolves.toBeNull();
  });
});

describe("registerExpoPushTokenWithApi", () => {
  it("registers nothing when no token is available", async () => {
    mockGetPermissions.mockResolvedValueOnce({ status: "denied" });
    await registerExpoPushTokenWithApi("access");
    expect(mockUpsertPushToken).not.toHaveBeenCalled();
  });

  it("registers a guest device without a stored session or time zone", async () => {
    await registerExpoPushTokenWithApi("access");
    expect(mockUpsertPushToken).toHaveBeenCalledWith(
      "access",
      expect.objectContaining({ token: "ExponentPushToken[edge]", deviceId: "device-1" }),
    );
    await registerExpoPushTokenWithApi("access");
    expect(mockUpsertPushToken).toHaveBeenCalledTimes(1);
  });
});

describe("web push edge cases", () => {
  usePlatform({ OS: "web" });
  let restoreBrowser: () => void = () => {};

  beforeEach(() => {
    mockNotificationsOs.current = "web";
  });
  afterEach(() => restoreBrowser());

  it("needs an installed app on iOS Safari", () => {
    restoreBrowser = installBrowser({
      userAgent: IPHONE_SAFARI_UA,
      platform: "iPhone",
      maxTouchPoints: 5,
      serviceWorker: {},
      notification: { permission: "granted" },
      pushManager: true,
    });
    expect(canRegisterWebPushToken()).toBe(false);
    restoreBrowser();
    restoreBrowser = installBrowser({
      userAgent: IPHONE_SAFARI_UA,
      platform: "iPhone",
      maxTouchPoints: 5,
      standalone: true,
      serviceWorker: {},
      notification: { permission: "granted" },
      pushManager: true,
    });
    expect(canRegisterWebPushToken()).toBe(true);
  });

  it("treats a missing Notification constructor as not granted", async () => {
    restoreBrowser = installBrowser({
      serviceWorker: { ready: Promise.resolve({ pushManager: {} }) },
      pushManager: true,
      window: { Notification: undefined },
    });
    await expect(registerWebPushSubscriptionWithApi("access")).resolves.toBeNull();
  });

  it("returns null when the service worker has no push manager", async () => {
    restoreBrowser = installBrowser({
      serviceWorker: { ready: Promise.resolve({}) },
      notification: { permission: "granted" },
      pushManager: true,
    });
    await expect(registerWebPushSubscriptionWithApi("access")).resolves.toBeNull();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("registers a guest subscription without a time zone", async () => {
    const subscription = { toJSON: () => SUBSCRIPTION, unsubscribe: jest.fn(async () => true) };
    restoreBrowser = installBrowser({
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: { getSubscription: jest.fn(async () => subscription) },
        }),
      },
      notification: { permission: "granted" },
      pushManager: true,
    });
    await unsubscribeWebPushSubscription();
    await expect(registerWebPushSubscriptionWithApi("access")).resolves.toEqual(SUBSCRIPTION);
    expect(mockUpsertPushToken).toHaveBeenCalledWith(
      "access",
      expect.objectContaining({ token: JSON.stringify(SUBSCRIPTION), platform: "web" }),
    );
  });

  it("unsubscribes without a push manager, and does nothing without a service worker", async () => {
    restoreBrowser = installBrowser({ serviceWorker: { ready: Promise.resolve({}) } });
    await expect(unsubscribeWebPushSubscription()).resolves.toBeUndefined();
    restoreBrowser();
    restoreBrowser = installBrowser({});
    const hadServiceWorker = "serviceWorker" in navigator;
    await expect(unsubscribeWebPushSubscription()).resolves.toBeUndefined();
    expect(hadServiceWorker).toBe(false);
  });

  describe("no service worker ever registered (`ready` never settles)", () => {
    const neverReady = () => new Promise<never>(() => {});

    it("unsubscribe (sign-out) returns at once instead of hanging", async () => {
      restoreBrowser = installBrowser({
        serviceWorker: {
          get ready() {
            return neverReady();
          },
          getRegistration: jest.fn(async () => undefined),
        },
        pushManager: true,
      });
      await expect(unsubscribeWebPushSubscription()).resolves.toBeUndefined();
    });

    it("registration gives up instead of hanging", async () => {
      restoreBrowser = installBrowser({
        serviceWorker: {
          get ready() {
            return neverReady();
          },
          getRegistration: jest.fn(async () => undefined),
        },
        notification: { permission: "granted" },
        pushManager: true,
      });
      await expect(registerWebPushSubscriptionWithApi("access")).resolves.toBeNull();
      expect(mockUpsertPushToken).not.toHaveBeenCalled();
    });

    it("a registered worker that never activates times out", async () => {
      jest.useFakeTimers();
      try {
        restoreBrowser = installBrowser({
          serviceWorker: {
            get ready() {
              return neverReady();
            },
            getRegistration: jest.fn(async () => ({})),
          },
        });
        const pending = unsubscribeWebPushSubscription();
        await jest.advanceTimersByTimeAsync(SERVICE_WORKER_READY_TIMEOUT_MS);
        await expect(pending).resolves.toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

describe("unsubscribeWebPushSubscription off the web", () => {
  it("does nothing", async () => {
    const ready = jest.fn();
    const restore = installBrowser({
      serviceWorker: {
        get ready() {
          return ready();
        },
      },
    });
    try {
      await unsubscribeWebPushSubscription();
      expect(ready).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
