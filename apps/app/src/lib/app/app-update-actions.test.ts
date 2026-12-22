import { Linking } from "react-native";

import { installBrowser } from "@/test-support/browser";
import { buildAppVersionMeta } from "@/test-support/fixtures/app-version";
import { mockExpoConstants, resetExpoConstantsMock } from "@/test-support/mocks/expo-constants";
import { usePlatform } from "@/test-support/platform";

import {
  isWebPlatform,
  performAppUpdate,
  reloadWebWithCacheBust,
  resolveStoreUrl,
  resolveTvosStoreUrls,
} from "./app-update-actions";

jest.mock("expo-constants", () => require("@/test-support/mocks/expo-constants").expoConstantsMock);

const mockMarkDismissed = jest.fn();
jest.mock("@/lib/app/app-update-dismiss", () => ({
  markWebSoftUpdateDismissedSync: (version: string) => mockMarkDismissed(version),
}));

let openURL: jest.SpyInstance;
beforeEach(() => {
  resetExpoConstantsMock();
  mockMarkDismissed.mockClear();
  openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  openURL.mockClear();
});

describe("resolveStoreUrl", () => {
  it.each([
    "https://apps.apple.com/app/id1",
    "https://play.google.com/store/apps/details?id=x",
    "https://testflight.apple.com/join/abc",
  ])("trusts the server store URL %s", (storeUrl) => {
    expect(resolveStoreUrl(buildAppVersionMeta({ storeUrl }))).toBe(storeUrl);
  });

  it.each(["http://apps.apple.com/x", "https://evil.example/x", "not a url"])(
    "falls back from the untrusted URL %s to the App Store on iOS",
    (storeUrl) => {
      expect(resolveStoreUrl(buildAppVersionMeta({ storeUrl }), "ar")).toMatch(
        /^https:\/\/apps\.apple\.com\//,
      );
    },
  );

  describe("on Android", () => {
    usePlatform({ OS: "android" });

    it("uses the Play Store when the package is configured", () => {
      mockExpoConstants.expoConfig = { android: { package: "app.munib" } };
      expect(resolveStoreUrl(buildAppVersionMeta())).toMatch(/play\.google\.com/);
    });

    it("returns null without a package", () => {
      expect(resolveStoreUrl(buildAppVersionMeta())).toBeNull();
    });
  });

  describe("on Android TV", () => {
    usePlatform({ OS: "android", isTV: true, constants: { Manufacturer: "Google", Model: "G" } });

    it("opens the Play Store app instead of a web listing", () => {
      mockExpoConstants.expoConfig = { android: { package: "app.munib" } };
      const storeUrl = "https://play.google.com/store/apps/details?id=app.munib";
      expect(resolveStoreUrl(buildAppVersionMeta({ storeUrl }))).toBe(
        "market://details?id=app.munib",
      );
    });

    it("returns null without a package", () => {
      expect(resolveStoreUrl(buildAppVersionMeta())).toBeNull();
    });
  });

  describe("on Apple TV", () => {
    usePlatform({ OS: "ios", isTV: true });

    it("deep-links into the tvOS App Store app, ignoring the phone listing", () => {
      const storeUrl = "https://apps.apple.com/app/id1";
      expect(resolveStoreUrl(buildAppVersionMeta({ storeUrl }), "en")).toMatch(
        /^com\.apple\.TVAppStore:\/\/itunes\.apple\.com\/app\/id\d+$/,
      );
    });

    it("ends the fallback chain with the https listing", () => {
      const urls = resolveTvosStoreUrls();
      expect(urls[1]).toMatch(/^itms-apps:\/\//);
      expect(urls.at(-1)).toMatch(/^https:\/\/apps\.apple\.com\/app\/id\d+$/);
    });
  });

  describe("on Fire TV", () => {
    usePlatform({
      OS: "android",
      isTV: true,
      constants: { Manufacturer: "Amazon", Model: "AFTKA" },
    });

    it("links to the Amazon Appstore (Fire TV has no Play Store)", () => {
      mockExpoConstants.expoConfig = { android: { package: "app.munib" } };
      const storeUrl = "https://play.google.com/store/apps/details?id=app.munib";
      expect(resolveStoreUrl(buildAppVersionMeta({ storeUrl }))).toBe(
        "amzn://apps/android?p=app.munib",
      );
    });
  });
});

describe("performAppUpdate", () => {
  it("opens the store on native", () => {
    performAppUpdate(buildAppVersionMeta(), { locale: "en" });
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/apps\.apple\.com/));
  });

  it("opens the store and reports success", async () => {
    await expect(performAppUpdate(buildAppVersionMeta())).resolves.toBe(true);
  });

  it("reports (never throws) a store that cannot be opened", async () => {
    openURL.mockRejectedValueOnce(new Error("no store"));
    await expect(performAppUpdate(buildAppVersionMeta())).resolves.toBe(false);
  });

  describe("on Android without a configured package", () => {
    usePlatform({ OS: "android" });

    it("reports failure without opening anything (no store to send the user to)", async () => {
      await expect(performAppUpdate(buildAppVersionMeta())).resolves.toBe(false);
      expect(openURL).not.toHaveBeenCalled();
    });
  });

  describe("on Apple TV", () => {
    usePlatform({ OS: "ios", isTV: true });

    it("falls through store links the OS cannot open", async () => {
      openURL.mockRejectedValueOnce(new Error("no handler")).mockRejectedValueOnce(new Error("no"));
      await expect(performAppUpdate(buildAppVersionMeta())).resolves.toBe(true);
      expect(openURL.mock.calls.map(([url]) => url)).toEqual(resolveTvosStoreUrls());
    });

    it("reports failure when no store link opens", async () => {
      openURL.mockRejectedValue(new Error("no handler"));
      await expect(performAppUpdate(buildAppVersionMeta())).resolves.toBe(false);
      expect(openURL).toHaveBeenCalledTimes(resolveTvosStoreUrls().length);
    });

    it("stops at the first link that opens", async () => {
      await performAppUpdate(buildAppVersionMeta());
      expect(openURL).toHaveBeenCalledTimes(1);
      expect(openURL).toHaveBeenCalledWith(resolveTvosStoreUrls()[0]);
    });
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });
    let location: { href: string; assign: jest.Mock; reload: jest.Mock };
    let restore: () => void = () => {};

    beforeEach(() => {
      location = { href: "https://app.example/settings?x=1", assign: jest.fn(), reload: jest.fn() };
      restore = installBrowser({ window: { location } });
    });
    afterEach(() => restore());

    it("marks a soft update dismissed and reloads with a cache-buster", () => {
      performAppUpdate(buildAppVersionMeta({ latestVersion: "1.2.0" }));
      expect(mockMarkDismissed).toHaveBeenCalledWith("1.2.0");
      expect(location.assign).toHaveBeenCalledWith(expect.stringMatching(/\?x=1&_cb=\d+$/));
    });

    it("does not mark hard updates dismissed", () => {
      performAppUpdate(buildAppVersionMeta({ updateRequired: "hard" }), { isHard: true });
      expect(mockMarkDismissed).not.toHaveBeenCalled();
      expect(location.assign).toHaveBeenCalled();
    });

    it("reloads without marking anything when the server sent no latest version", async () => {
      await expect(performAppUpdate(buildAppVersionMeta({ latestVersion: "" }))).resolves.toBe(
        true,
      );
      expect(mockMarkDismissed).not.toHaveBeenCalled();
      expect(location.assign).toHaveBeenCalled();
    });

    it("falls back to a plain reload for an unparsable URL", () => {
      location.href = "::bad::";
      reloadWebWithCacheBust();
      expect(location.reload).toHaveBeenCalled();
    });

    it("does nothing during a static (window-less) render", () => {
      const restoreWindow = installBrowser({ window: { window: undefined } });
      try {
        reloadWebWithCacheBust();
      } finally {
        restoreWindow();
      }
      expect(location.assign).not.toHaveBeenCalled();
      expect(location.reload).not.toHaveBeenCalled();
    });

    it("reports the web platform", () => {
      expect(isWebPlatform()).toBe(true);
    });
  });
});

it("reports native platforms as not web", () => {
  expect(isWebPlatform()).toBe(false);
});
