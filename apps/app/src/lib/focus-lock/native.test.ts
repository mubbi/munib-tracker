import { loadOnPlatformWithNativeModules } from "@/test-support/mocks/expo-native-modules";
import { type PlatformOverrides, setPlatform } from "@/test-support/platform";

type Native = typeof import("./native");

function fakeModule() {
  return {
    isSupported: jest.fn(() => true),
    authorizationStatus: jest.fn(async () => "granted"),
    requestAuthorization: jest.fn(async () => "granted"),
    pickApps: jest.fn(async () => ({ count: 3 })),
    selectionCount: jest.fn(async () => 3),
    setPlan: jest.fn(async () => undefined),
    endWindowNow: jest.fn(async () => undefined),
    status: jest.fn(async () => ({ active: true, windowId: "w", emergencyLeft: 1 })),
    reset: jest.fn(async () => undefined),
    permissions: jest.fn(async () => ({
      usageAccess: true,
      overlay: false,
      exactAlarm: true,
      notifications: true,
      batteryUnrestricted: false,
    })),
    setBlockedPackages: jest.fn(async (pkgs: string[]) => ({ count: pkgs.length })),
  };
}

let restore: () => void = () => {};
const ENV = "EXPO_PUBLIC_FOCUS_LOCK_HARD_IOS";
afterEach(() => {
  restore();
  delete process.env[ENV];
});

function load(module: ReturnType<typeof fakeModule> | null, platform: PlatformOverrides): Native {
  const loaded = loadOnPlatformWithNativeModules(
    platform,
    module ? { MunibFocusLock: module } : {},
    () => require("./native"),
  );
  restore = loaded.restore;
  return loaded.module as Native;
}

describe("soft fallback (no hard block)", () => {
  it.each([
    ["web", { OS: "web" as const }],
    ["Android TV", { OS: "android" as const, isTV: true }],
    ["iOS with the hard block switched off (D17, =0)", { OS: "ios" as const }],
  ])("no-ops on %s", async (_label, platform) => {
    process.env[ENV] = "0";
    const fake = fakeModule();
    const native = load(fake, platform);
    expect(native.focusLockCapability()).toBe("soft");
    expect(native.focusLockPlatform()).toBeNull();
    expect(await native.requestAuthorization()).toBe("denied");
    expect(await native.pickApps()).toEqual({ count: 0 });
    await native.setPlan([], {} as never);
    await native.endWindowNow("w");
    expect(await native.status()).toEqual({ active: false, emergencyLeft: 0 });
    expect(fake.setPlan).not.toHaveBeenCalled();
  });
});

describe("hard block", () => {
  it("calls through on Android", async () => {
    const fake = fakeModule();
    const native = load(fake, { OS: "android" });
    expect(native.focusLockCapability()).toBe("hard");
    expect(native.focusLockPlatform()).toBe("android");
    await native.setPlan([], {} as never);
    expect(fake.setPlan).toHaveBeenCalled();
    await native.endWindowNow();
    expect(fake.endWindowNow).toHaveBeenCalledWith(null);
    expect((await native.androidPermissions()).overlay).toBe(false);
    expect(await native.setBlockedPackages(["a", "b"])).toEqual({ count: 2 });
  });

  it("loads on iOS by default (Family Controls Distribution granted)", () => {
    const native = load(fakeModule(), { OS: "ios" });
    expect(native.focusLockCapability()).toBe("hard");
    expect(native.isHardIosFlagOn()).toBe(true);
  });

  it("swallows native failures with safe defaults", async () => {
    const fake = fakeModule();
    fake.status.mockRejectedValue(new Error("native"));
    fake.setPlan.mockRejectedValue(new Error("native"));
    fake.isSupported.mockImplementation(() => {
      throw new Error("native");
    });
    const native = load(fake, { OS: "android" });
    expect(native.focusLockCapability()).toBe("soft");
    await expect(native.setPlan([], {} as never)).resolves.toBeUndefined();
    expect(await native.status()).toEqual({ active: false, emergencyLeft: 0 });
  });
});

describe("native wrappers — full contract", () => {
  type Fake = ReturnType<typeof fakeModule> & {
    openSettings: jest.Mock;
    listLaunchableApps: jest.Mock;
    blockedPackages: jest.Mock;
  };

  function fullModule(): Fake {
    return {
      ...fakeModule(),
      openSettings: jest.fn(async () => undefined),
      listLaunchableApps: jest.fn(async () => ({
        apps: [{ packageName: "com.example", label: "Example" }],
        context: { launcher: "com.launcher" },
      })),
      blockedPackages: jest.fn(async () => ["com.example"]),
    };
  }

  it("returns safe defaults for every call without a native module", async () => {
    const native = load(null, { OS: "android" });
    expect(native.focusLockCapability()).toBe("soft");
    expect(native.focusLockPlatform()).toBeNull();
    expect(await native.authorizationStatus()).toBe("denied");
    expect(await native.selectionCount()).toBe(0);
    await expect(native.resetNative()).resolves.toBeUndefined();
    expect(await native.androidPermissions()).toEqual({
      usageAccess: false,
      overlay: false,
      exactAlarm: false,
      notifications: false,
      batteryUnrestricted: false,
    });
    await expect(native.openAndroidSettings("overlay")).resolves.toBeUndefined();
    expect(await native.listLaunchableApps()).toEqual({ apps: [], context: null });
    expect(await native.blockedPackages()).toEqual([]);
    expect(await native.setBlockedPackages(["a"])).toEqual({ count: 0 });
  });

  it("passes every call through to the module on Android", async () => {
    const fake = fullModule();
    const native = load(fake, { OS: "android" });
    expect(await native.authorizationStatus()).toBe("granted");
    expect(await native.requestAuthorization()).toBe("granted");
    expect(await native.pickApps()).toEqual({ count: 3 });
    expect(await native.selectionCount()).toBe(3);
    await native.endWindowNow("w1");
    expect(fake.endWindowNow).toHaveBeenCalledWith("w1");
    expect(await native.status()).toEqual({ active: true, windowId: "w", emergencyLeft: 1 });
    await native.resetNative();
    expect(fake.reset).toHaveBeenCalled();
    await native.openAndroidSettings("battery");
    expect(fake.openSettings).toHaveBeenCalledWith("battery");
    expect(await native.listLaunchableApps()).toEqual({
      apps: [{ packageName: "com.example", label: "Example" }],
      context: { launcher: "com.launcher" },
    });
    expect(await native.blockedPackages()).toEqual(["com.example"]);
  });

  it("falls back to safe defaults when each native call fails", async () => {
    const fake = fullModule();
    const fail = () => Promise.reject(new Error("native"));
    for (const fn of [
      fake.authorizationStatus,
      fake.requestAuthorization,
      fake.pickApps,
      fake.selectionCount,
      fake.endWindowNow,
      fake.reset,
      fake.permissions,
      fake.openSettings,
      fake.listLaunchableApps,
      fake.blockedPackages,
      fake.setBlockedPackages,
    ]) {
      fn.mockImplementation(fail);
    }
    const native = load(fake, { OS: "android" });
    expect(await native.authorizationStatus()).toBe("denied");
    expect(await native.requestAuthorization()).toBe("denied");
    expect(await native.pickApps()).toEqual({ count: 0 });
    expect(await native.selectionCount()).toBe(0);
    await expect(native.endWindowNow("w")).resolves.toBeUndefined();
    await expect(native.resetNative()).resolves.toBeUndefined();
    expect((await native.androidPermissions()).usageAccess).toBe(false);
    await expect(native.openAndroidSettings("usageAccess")).resolves.toBeUndefined();
    expect(await native.listLaunchableApps()).toEqual({ apps: [], context: null });
    expect(await native.blockedPackages()).toEqual([]);
    expect(await native.setBlockedPackages(["a"])).toEqual({ count: 0 });
  });

  it("reports iOS and skips the Android-only calls the iOS module lacks", async () => {
    const { permissions: _p, setBlockedPackages: _s, ...iosModule } = fakeModule();
    const native = load(iosModule as ReturnType<typeof fakeModule>, { OS: "ios" });
    expect(native.focusLockPlatform()).toBe("ios");
    expect((await native.androidPermissions()).overlay).toBe(false);
    await expect(native.openAndroidSettings("overlay")).resolves.toBeUndefined();
    expect(await native.listLaunchableApps()).toEqual({ apps: [], context: null });
    expect(await native.blockedPackages()).toEqual([]);
    expect(await native.setBlockedPackages(["a"])).toEqual({ count: 0 });
  });

  it("is soft when the module reports no support", () => {
    const fake = fakeModule();
    fake.isSupported.mockReturnValue(false);
    expect(load(fake, { OS: "android" }).focusLockCapability()).toBe("soft");
  });

  it.each([
    [undefined, true],
    ["1", true],
    [" FALSE ", false],
    ["0", false],
  ])("reads the iOS hard-block flag %p as %p", (value, expected) => {
    const native = load(null, { OS: "web" });
    if (value === undefined) delete process.env[ENV];
    else process.env[ENV] = value;
    expect(native.isHardIosFlagOn()).toBe(expected);
  });
});

describe("focusLockPlatform on an unexpected OS", () => {
  it("reports no platform when the OS no longer reads as iOS or Android", () => {
    const native = load(fakeModule(), { OS: "android" });
    const restoreOs = setPlatform({ OS: "web" });
    try {
      expect(native.focusLockPlatform()).toBeNull();
    } finally {
      restoreOs();
    }
  });
});
