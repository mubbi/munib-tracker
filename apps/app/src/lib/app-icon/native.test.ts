import { loadOnPlatformWithNativeModules } from "@/test-support/mocks/expo-native-modules";
import type { PlatformOverrides } from "@/test-support/platform";

type Native = typeof import("./native");

function fakeModule(
  overrides: Partial<Record<"isSupported" | "getIconName" | "setIconName", jest.Mock>> = {},
) {
  return {
    isSupported: jest.fn(async () => true),
    getIconName: jest.fn(async (): Promise<string | null> => null),
    setIconName: jest.fn(async (_name: string | null) => true),
    ...overrides,
  };
}

let restore: () => void = () => {};
afterEach(() => restore());

function load(module: ReturnType<typeof fakeModule> | null, platform: PlatformOverrides): Native {
  const loaded = loadOnPlatformWithNativeModules(
    platform,
    module ? { MunibAppIcon: module } : {},
    () => require("./native") as Native,
  );
  restore = loaded.restore;
  return loaded.module;
}

describe("app icon native wrappers without the module", () => {
  it.each<PlatformOverrides>([{ OS: "web" }, { OS: "ios", isTV: true }, { OS: "ios" }])(
    "is a safe no-op (%o)",
    async (platform) => {
      const mod = fakeModule();
      const native = load(platform.OS === "ios" && !platform.isTV ? null : mod, platform);
      expect(native.isAppIconModuleAvailable()).toBe(false);
      await expect(native.appIconSupported()).resolves.toBe(false);
      await expect(native.getAppIcon()).resolves.toBeNull();
      await expect(native.setAppIcon("ramadan")).resolves.toBe(false);
      expect(native.appIconAppliesInBackground()).toBe(false);
      expect(mod.isSupported).not.toHaveBeenCalled();
      expect(mod.setIconName).not.toHaveBeenCalled();
    },
  );
});

describe("app icon native wrappers with the module", () => {
  it("reports support from the module", async () => {
    const mod = fakeModule({ isSupported: jest.fn(async () => false) });
    const native = load(mod, { OS: "ios" });
    expect(native.isAppIconModuleAvailable()).toBe(true);
    await expect(native.appIconSupported()).resolves.toBe(false);
    expect(mod.isSupported).toHaveBeenCalled();
  });

  it("treats a throwing support check as unsupported", async () => {
    const mod = fakeModule({
      isSupported: jest.fn(async () => {
        throw new Error("boom");
      }),
    });
    const native = load(mod, { OS: "ios" });
    await expect(native.appIconSupported()).resolves.toBe(false);
  });

  it.each([
    ["a known icon id", "hajj", "hajj"],
    ["an unknown icon name", "legacyIcon", null],
    ["the primary icon", null, null],
  ])("maps %s to the app icon id", async (_label, name, expected) => {
    const mod = fakeModule({ getIconName: jest.fn(async () => name) });
    const native = load(mod, { OS: "android" });
    await expect(native.getAppIcon()).resolves.toBe(expected);
  });

  it("forwards icon changes to the module", async () => {
    const mod = fakeModule({ setIconName: jest.fn(async () => false) });
    const native = load(mod, { OS: "ios" });
    await expect(native.setAppIcon(null)).resolves.toBe(false);
    expect(mod.setIconName).toHaveBeenCalledWith(null);
  });

  it.each<[PlatformOverrides, boolean]>([
    [{ OS: "android" }, true],
    [{ OS: "ios" }, false],
  ])("applies changes in the background only on Android (%o)", (platform, expected) => {
    const native = load(fakeModule(), platform);
    expect(native.appIconAppliesInBackground()).toBe(expected);
  });
});
