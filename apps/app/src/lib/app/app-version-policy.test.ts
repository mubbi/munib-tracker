import { describe, expect, it } from "@jest/globals";
import { needsExplicitVersionPolling } from "@/lib/app/app-version-background-check";
import {
  clientNeedsUpdate,
  isHardUpdateBlockingApp,
  isPendingUpdate,
  normalizeIncomingVersionMeta,
  repromptsEveryLaunch,
  shouldShowSettingsUpdateBadge,
  shouldShowUpdateModal,
} from "@/lib/app/app-version-policy";
import { resolveAppPlatform, resolveAppVersionPlatform } from "@/lib/app/resolve-app-platform";
import { buildAppVersionMeta } from "@/test-support/fixtures/app-version";
import { usePlatform } from "@/test-support/platform";

describe("appVersionPolicy", () => {
  const softMeta = {
    updateRequired: "soft" as const,
    latestVersion: "2.0.0",
    minSoftVersion: "1.5.0",
    minHardVersion: "1.0.0",
    message: null,
    storeUrl: null,
  };

  it("shows soft modal until dismissed", () => {
    expect(shouldShowUpdateModal(softMeta, false)).toBe(true);
    expect(shouldShowUpdateModal(softMeta, true)).toBe(false);
  });

  it("shows settings badge only after soft dismiss", () => {
    expect(shouldShowSettingsUpdateBadge(softMeta, false)).toBe(false);
    expect(shouldShowSettingsUpdateBadge(softMeta, true)).toBe(true);
  });

  it("blocks app on hard update", () => {
    expect(
      isHardUpdateBlockingApp("hard", true, {
        ...softMeta,
        updateRequired: "hard",
      }),
    ).toBe(true);
  });

  it("ignores stale meta when client already current", () => {
    expect(normalizeIncomingVersionMeta(null, softMeta, "2.0.0")).toBeNull();
  });
});

describe("needsExplicitVersionPolling", () => {
  it("polls for guests", () => {
    expect(needsExplicitVersionPolling({ isLoggedIn: false, isOnline: true })).toBe(true);
  });

  it("polls when offline", () => {
    expect(needsExplicitVersionPolling({ isLoggedIn: true, isOnline: false })).toBe(true);
  });

  it("skips interval poll when signed in and online", () => {
    expect(needsExplicitVersionPolling({ isLoggedIn: true, isOnline: true })).toBe(false);
  });
});

describe("clientNeedsUpdate", () => {
  it.each([
    ["hard, below the minimum", "0.4.0", { updateRequired: "hard" as const }, true],
    ["hard, at the minimum", "0.5.0", { updateRequired: "hard" as const }, false],
    ["soft, below the soft minimum", "1.0.0", {}, true],
    ["soft, below latest only", "1.1.5", {}, true],
    ["soft, current", "1.2.0", {}, false],
    ["none", "0.1.0", { updateRequired: "none" as const }, false],
  ])("%s → %p", (_label, client, overrides, expected) => {
    expect(clientNeedsUpdate(client, buildAppVersionMeta(overrides))).toBe(expected);
  });
});

describe("repromptsEveryLaunch", () => {
  // Fixture gate: hard 0.5.0 ≤ soft 1.1.0 ≤ latest 1.2.0.
  it.each([
    ["below the soft minimum", "1.0.0", {}, true],
    ["at the soft minimum (remembered dismissal)", "1.1.0", {}, false],
    ["between soft minimum and latest", "1.1.5", {}, false],
    ["a hard update (never dismissible)", "0.4.0", { updateRequired: "hard" as const }, false],
    ["no update", "1.0.0", { updateRequired: "none" as const }, false],
  ])("%s → %p", (_label, client, overrides, expected) => {
    expect(repromptsEveryLaunch(client, buildAppVersionMeta(overrides))).toBe(expected);
  });

  it("is false without metadata", () => {
    expect(repromptsEveryLaunch("1.0.0", null)).toBe(false);
  });
});

describe("normalizeIncomingVersionMeta / isPendingUpdate", () => {
  it("drops metadata that requires nothing", () => {
    expect(
      normalizeIncomingVersionMeta(null, buildAppVersionMeta({ updateRequired: "none" }), "1.0.0"),
    ).toBeNull();
    expect(isPendingUpdate(null)).toBe(false);
  });

  it("keeps metadata the client still needs", () => {
    const meta = buildAppVersionMeta();
    expect(normalizeIncomingVersionMeta(null, meta, "1.0.0")).toBe(meta);
    expect(isPendingUpdate(meta)).toBe(true);
  });

  it("never badges settings for a hard update", () => {
    expect(
      shouldShowSettingsUpdateBadge(buildAppVersionMeta({ updateRequired: "hard" }), true),
    ).toBe(false);
    expect(shouldShowSettingsUpdateBadge(null, true)).toBe(false);
  });

  it("always shows the modal for hard updates", () => {
    expect(shouldShowUpdateModal(buildAppVersionMeta({ updateRequired: "hard" }), true)).toBe(true);
  });
});

describe("resolveAppPlatform / resolveAppVersionPlatform", () => {
  it("is ios on iPhone", () => {
    expect(resolveAppPlatform()).toBe("ios");
    expect(resolveAppVersionPlatform()).toBe("ios");
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it("is web", () => {
      expect(resolveAppPlatform()).toBe("web");
      expect(resolveAppVersionPlatform()).toBe("web");
    });
  });

  describe("on Android phone", () => {
    usePlatform({ OS: "android" });

    it("is android", () => {
      expect(resolveAppPlatform()).toBe("android");
      expect(resolveAppVersionPlatform()).toBe("android");
    });
  });

  describe("on Apple TV", () => {
    usePlatform({ OS: "ios", isTV: true });

    it("gates on the tvos row but keeps the ios OS family for payloads", () => {
      expect(resolveAppVersionPlatform()).toBe("tvos");
      expect(resolveAppPlatform()).toBe("ios");
    });
  });

  describe("on Android TV", () => {
    usePlatform({ OS: "android", isTV: true });

    it("gates on the android-tv row but keeps the android OS family for payloads", () => {
      expect(resolveAppVersionPlatform()).toBe("android-tv");
      expect(resolveAppPlatform()).toBe("android");
    });
  });

  describe("on Fire TV", () => {
    usePlatform({
      OS: "android",
      isTV: true,
      constants: { Manufacturer: "Amazon", Model: "AFTKA" },
    });

    it("gates on the fire-tv row, apart from Android TV", () => {
      expect(resolveAppVersionPlatform()).toBe("fire-tv");
      expect(resolveAppPlatform()).toBe("android");
    });
  });
});
