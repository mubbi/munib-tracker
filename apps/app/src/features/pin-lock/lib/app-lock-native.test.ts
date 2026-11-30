import {
  isAppLockOnNow,
  reapplySecureWindow,
  syncAppLockToNative,
} from "@/features/pin-lock/lib/app-lock-native";
import { APP_LOCK_FLAG_KEY, WIDGET_APP_GROUP } from "@/lib/appSurfaces/config";
import {
  nativeSetAppLockEnabled,
  nativeSetSecureWindow,
} from "@/lib/external-commands/native-bridge";
import { usePlatform } from "@/test-support/platform";

const mockMarkActionOpensApp = jest.fn(async (_opensApp: boolean) => undefined);
jest.mock("@/notifications/scheduler", () => ({
  setReminderMarkActionOpensApp: (opensApp: boolean) => mockMarkActionOpensApp(opensApp),
}));
jest.mock("@/lib/external-commands/native-bridge", () => ({
  nativeSetSecureWindow: jest.fn(async () => true),
  nativeSetAppLockEnabled: jest.fn(async () => undefined),
}));

const mockStorageSet = jest.fn();
const mockStorageGroups: string[] = [];
const mockReloadWidget = jest.fn();
const mockReloadControls = jest.fn();

jest.mock("@bacons/apple-targets/build/ExtensionStorage", () => ({
  ExtensionStorage: class {
    static reloadWidget = mockReloadWidget;
    static reloadControls = mockReloadControls;
    constructor(group: string) {
      mockStorageGroups.push(group);
    }
    set = mockStorageSet;
  },
}));

const secureWindow = jest.mocked(nativeSetSecureWindow);
const appLockFlag = jest.mocked(nativeSetAppLockEnabled);

beforeEach(() => {
  jest.clearAllMocks();
  mockStorageGroups.length = 0;
});

describe("on an Android phone", () => {
  usePlatform({ OS: "android", isTV: false });

  it.each([true, false])("sets FLAG_SECURE and the prefs flag to %p", async (enabled) => {
    await syncAppLockToNative(enabled);
    expect(secureWindow).toHaveBeenCalledWith(enabled);
    expect(appLockFlag).toHaveBeenCalledWith(enabled);
    expect(mockStorageSet).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "re-registers the reminder Mark action and remembers App Lock = %p",
    async (enabled) => {
      await syncAppLockToNative(enabled);
      expect(mockMarkActionOpensApp).toHaveBeenCalledWith(enabled);
      expect(isAppLockOnNow()).toBe(enabled);
    },
  );

  it("re-applies FLAG_SECURE on demand", async () => {
    await reapplySecureWindow(true);
    expect(secureWindow).toHaveBeenCalledWith(true);
  });
});

describe("on iOS", () => {
  usePlatform({ OS: "ios", isTV: false });

  it.each([
    [true, 1],
    [false, 0],
  ])("writes the App Group flag (%p → %p) and reloads widgets + controls", async (on, value) => {
    await syncAppLockToNative(on);
    expect(mockStorageGroups).toEqual([WIDGET_APP_GROUP]);
    expect(mockStorageSet).toHaveBeenCalledWith(APP_LOCK_FLAG_KEY, value);
    expect(mockReloadWidget).toHaveBeenCalled();
    expect(mockReloadControls).toHaveBeenCalled();
    expect(secureWindow).not.toHaveBeenCalled();
    expect(appLockFlag).not.toHaveBeenCalled();
    expect(mockMarkActionOpensApp).toHaveBeenCalledWith(on);
  });

  it("never touches FLAG_SECURE", async () => {
    await reapplySecureWindow(true);
    expect(secureWindow).not.toHaveBeenCalled();
  });

  it("swallows an ExtensionStorage failure (Expo Go)", async () => {
    mockStorageSet.mockImplementationOnce(() => {
      throw new Error("no module");
    });
    await expect(syncAppLockToNative(true)).resolves.toBeUndefined();
  });
});

describe.each([
  ["web", { OS: "web" as const, isTV: false }],
  ["Android TV", { OS: "android" as const, isTV: true }],
  ["Apple TV", { OS: "ios" as const, isTV: true }],
])("on %s", (_label, platform) => {
  usePlatform(platform);

  it("does nothing natively", async () => {
    await syncAppLockToNative(true);
    await reapplySecureWindow(true);
    expect(secureWindow).not.toHaveBeenCalled();
    expect(appLockFlag).not.toHaveBeenCalled();
    expect(mockStorageSet).not.toHaveBeenCalled();
    expect(mockMarkActionOpensApp).not.toHaveBeenCalled();
  });
});
