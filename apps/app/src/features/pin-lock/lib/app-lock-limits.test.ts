import { type AppLockLimitId, appLockLimitsFor } from "./app-lock-limits";

const ids = (os: Parameters<typeof appLockLimitsFor>[0]["os"], tv = false) =>
  appLockLimitsFor({ os, tv }).map((limit) => limit.id);

describe("appLockLimitsFor", () => {
  it("lists the iPhone limits: app switcher, Siri, Apple Watch and the device unlock", () => {
    expect(ids("ios")).toEqual<AppLockLimitId[]>([
      "pinOnOpen",
      "hiddenInSwitcher",
      "markOpensApp",
      "reminderNeedsDeviceUnlock",
      "siriCantMark",
      "watchCantMark",
      "heldUntilUnlock",
    ]);
  });

  it("lists the Android limits: recents + screenshots blocked and Wear OS", () => {
    expect(ids("android")).toEqual<AppLockLimitId[]>([
      "pinOnOpen",
      "hiddenInRecentsNoScreenshots",
      "markOpensApp",
      "wearCantMark",
      "heldUntilUnlock",
    ]);
  });

  it("never claims blocked screenshots on iOS, or Siri / Apple Watch on Android", () => {
    expect(ids("ios")).not.toContain("hiddenInRecentsNoScreenshots");
    expect(ids("ios")).not.toContain("wearCantMark");
    expect(ids("android")).not.toContain("siriCantMark");
    expect(ids("android")).not.toContain("watchCantMark");
    expect(ids("android")).not.toContain("reminderNeedsDeviceUnlock");
  });

  it("words the Mark line for each platform's own surfaces", () => {
    const key = (os: "ios" | "android") =>
      appLockLimitsFor({ os, tv: false }).find((limit) => limit.id === "markOpensApp")?.textKey;
    expect(key("ios")).toBe("pinLock.limits.markOpensAppIos");
    expect(key("android")).toBe("pinLock.limits.markOpensAppAndroid");
  });

  it.each([
    ["web", "web", false],
    ["Apple TV", "ios", true],
    ["Android TV", "android", true],
    ["Windows", "windows", false],
  ] as const)("has nothing on %s, where App Lock isn't offered", (_label, os, tv) => {
    expect(appLockLimitsFor({ os, tv })).toEqual([]);
  });

  it("points every line at a pinLock.limits key", () => {
    for (const os of ["ios", "android"] as const) {
      for (const limit of appLockLimitsFor({ os, tv: false })) {
        expect(limit.textKey).toMatch(/^pinLock\.limits\.[A-Za-z]+$/);
      }
    }
  });
});
