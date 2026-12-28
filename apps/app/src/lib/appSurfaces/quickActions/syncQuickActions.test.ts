import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";

import {
  ANDROID_QUICK_ACTION_LIMIT,
  ANDROID_STATIC_SHORTCUT_COUNT,
  IOS_QUICK_ACTION_LIMIT,
} from "@/lib/appSurfaces/config";

const mockSetItems = jest.fn<(items: unknown[]) => Promise<void>>();
const mockIsSupported = jest.fn<() => Promise<boolean>>();

jest.mock("expo-quick-actions", () => ({
  isSupported: () => mockIsSupported(),
  setItems: (items: unknown[]) => mockSetItems(items),
  maxCount: undefined,
}));

jest.mock("@/lib/ramadan", () => ({
  getRamadanInfo: () => ({ isRamadan: false }),
}));

jest.mock("@/lib/sentry", () => ({
  captureAppException: jest.fn(),
}));

jest.mock("@/stores/location-store", () => ({
  locationStore: { getState: () => ({ location: null }) },
}));

import { QUICK_ACTION_REGISTRY } from "@/lib/appSurfaces/quickActions/registry";
import {
  definitionToAction,
  isLegacyAndroidQuickActionCastError,
  PRACTICE_QUICK_ACTION_ID,
  practiceQuickActionHref,
  resolveQuickActionHref,
  resolveQuickActionLimit,
  syncAppQuickActions,
} from "@/lib/appSurfaces/quickActions/syncQuickActions";
import { captureAppException } from "@/lib/sentry";
import { quranMemorizationStore } from "@/stores/quran-memorization-store";
import { usePlatformSwitch } from "@/test-support/platform";

const t = ((key: string, options?: { defaultValue?: string } | string) => {
  if (typeof options === "string") return options;
  return options?.defaultValue ?? key;
}) as import("i18next").TFunction;

describe("definitionToAction", () => {
  const def = QUICK_ACTION_REGISTRY[0];
  if (!def) throw new Error("expected a registered quick action");

  it("omits subtitle on Android so the native Record converter never sees null", () => {
    const action = definitionToAction(def, t, false);
    expect(action).toEqual({
      id: def.id,
      title: def.titleFallback,
      icon: def.androidIcon,
      params: { href: def.href },
    });
    expect(Object.hasOwn(action, "subtitle")).toBe(false);
  });

  it("includes subtitle on iOS", () => {
    const action = definitionToAction(def, t, true);
    expect(action.subtitle).toBe(def.subtitleFallback);
    expect(action.icon).toBe(def.iosSymbol);
  });

  it("uses the fallback label when i18n returns an empty string", () => {
    const empty = (() => "   ") as import("i18next").TFunction;
    const action = definitionToAction(def, empty, true);
    expect(action.title).toBe(def.titleFallback);
    expect(action.subtitle).toBe(def.subtitleFallback);
  });
});

describe("resolveQuickActionLimit", () => {
  it("uses the iOS haptic-touch cap", () => {
    expect(resolveQuickActionLimit(true, 15)).toBe(IOS_QUICK_ACTION_LIMIT);
  });

  it("leaves room for the static shortcut in the device-reported Android cap", () => {
    // Sentry: "Max number of dynamic shortcuts exceeded" on a device that allows 5.
    expect(resolveQuickActionLimit(false, 5)).toBe(4);
    expect(resolveQuickActionLimit(false, 15)).toBe(14);
    expect(resolveQuickActionLimit(false, 1)).toBe(0);
  });

  it("counts exactly the static shortcuts the config plugin writes", () => {
    const plugin = readFileSync(
      join(__dirname, "../../../../plugins/withExternalCommands.cjs"),
      "utf8",
    );
    expect(plugin.match(/<shortcut\s/g)).toHaveLength(ANDROID_STATIC_SHORTCUT_COUNT);
  });

  it("falls back to the Android recommendation when maxCount is missing", () => {
    expect(resolveQuickActionLimit(false)).toBe(ANDROID_QUICK_ACTION_LIMIT);
  });

  it("ignores a non-positive or non-finite Android maxCount", () => {
    expect(resolveQuickActionLimit(false, 0)).toBe(ANDROID_QUICK_ACTION_LIMIT);
    expect(resolveQuickActionLimit(false, -3)).toBe(ANDROID_QUICK_ACTION_LIMIT);
    expect(resolveQuickActionLimit(false, Number.NaN)).toBe(ANDROID_QUICK_ACTION_LIMIT);
  });
});

describe("syncAppQuickActions", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsSupported.mockResolvedValue(true);
    mockSetItems.mockResolvedValue(undefined);
    onPlatform({ OS: "android" });
  });

  it("sends Android items without undefined optional keys", async () => {
    await syncAppQuickActions(t);
    expect(mockSetItems).toHaveBeenCalledTimes(1);
    const items = mockSetItems.mock.calls[0]?.[0] as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(Object.hasOwn(item, "subtitle")).toBe(false);
      expect(typeof item.id).toBe("string");
      expect(typeof item.title).toBe("string");
      expect(typeof item.icon).toBe("string");
      expect(item.params).toEqual({ href: expect.any(String) });
    }
  });

  it("swallows native setItems rejections so they stay off the error boundary", async () => {
    mockSetItems.mockRejectedValue(
      new Error("Call to function 'ExpoQuickActions.setItems' has been rejected."),
    );
    await expect(syncAppQuickActions(t)).resolves.toBeUndefined();
    expect(captureAppException).toHaveBeenCalledTimes(1);
  });

  it("skips native work on web", async () => {
    onPlatform({ OS: "web" });
    await syncAppQuickActions(t);
    expect(mockIsSupported).not.toHaveBeenCalled();
    expect(mockSetItems).not.toHaveBeenCalled();
  });

  it("skips setItems when the device reports no shortcut support", async () => {
    mockIsSupported.mockResolvedValue(false);
    await syncAppQuickActions(t);
    expect(mockSetItems).not.toHaveBeenCalled();
  });

  it("does not report the legacy Android ActionObject cast NPE to Sentry", async () => {
    mockSetItems.mockRejectedValue(
      new Error(
        "Call to function 'ExpoQuickActions.setItems' has been rejected. → Caused by: Cannot cast 'class com.facebook.react.bridge.ReadableNativeMap' to 'class expo.modules.quickactions.ActionObject'",
      ),
    );
    await expect(syncAppQuickActions(t)).resolves.toBeUndefined();
    expect(captureAppException).not.toHaveBeenCalled();
  });
});

describe("isLegacyAndroidQuickActionCastError", () => {
  it("matches the production Sentry payload", () => {
    expect(
      isLegacyAndroidQuickActionCastError(
        new Error(
          "Call to function 'ExpoQuickActions.setItems' has been rejected. → Caused by: The 1st argument cannot be cast to type interface java.util.List<class expo.modules.quickactions.ActionObject>",
        ),
      ),
    ).toBe(true);
  });

  it("does not match unrelated setItems failures", () => {
    expect(
      isLegacyAndroidQuickActionCastError(
        new Error("Call to function 'ExpoQuickActions.setItems' has been rejected."),
      ),
    ).toBe(false);
  });
});

describe("resolveQuickActionHref", () => {
  it("prefers a trimmed href param", () => {
    expect(resolveQuickActionHref({ id: "x", title: "X", params: { href: " /qibla " } })).toBe(
      "/qibla",
    );
  });

  it("falls back to the registry href for the action id", () => {
    const def = QUICK_ACTION_REGISTRY.find((d) => d.id === "tracker");
    expect(resolveQuickActionHref({ id: "tracker", title: "T", params: { href: "  " } })).toBe(
      def?.href,
    );
  });

  it("returns null for unknown actions", () => {
    expect(resolveQuickActionHref({ title: "?" })).toBeNull();
  });
});

describe("Practise Qur'an shortcut (D68)", () => {
  const record = (nextReviewAt: string) => ({
    status: "practising" as const,
    successStreak: 1,
    intervalDays: 1,
    nextReviewAt,
    lastAttemptAt: "2026-11-01T00:00:00.000Z",
    lapses: 0,
    updatedAt: "2026-11-01T00:00:00.000Z",
  });

  beforeEach(() => {
    quranMemorizationStore.setState({ records: {}, isReady: false });
  });

  it("opens the practice hub before the revision queue has loaded", () => {
    expect(practiceQuickActionHref()).toBe("/quran/practice");
  });

  it("opens revision while ayahs are due, else the hub", () => {
    quranMemorizationStore.setState({ records: { "2:255": record("2000-01-01") }, isReady: true });
    expect(resolveQuickActionHref({ id: PRACTICE_QUICK_ACTION_ID, title: "x" })).toBe(
      "/quran/revision",
    );
    quranMemorizationStore.setState({ records: { "2:255": record("2999-01-01") }, isReady: true });
    expect(resolveQuickActionHref({ id: PRACTICE_QUICK_ACTION_ID, title: "x" })).toBe(
      "/quran/practice",
    );
  });

  it("registers the after-Salah sequence and recite-to-find shortcuts", () => {
    const hrefs = QUICK_ACTION_REGISTRY.map((d) => d.href);
    expect(hrefs).toContain("/tasbeeh/sequence");
    expect(hrefs).toContain("/verse-detector?mode=recite");
  });
});
