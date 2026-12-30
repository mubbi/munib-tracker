import { describe, expect, it } from "vitest";
import {
  APP_VERSION_PLATFORM_LABELS,
  APP_VERSION_PLATFORMS,
  isAppVersionPlatform,
  isTvAppVersionPlatform,
  normalizeAppVersionPlatform,
  resolveAppVersionPlatform,
} from "./app-version-platforms";

describe("normalizeAppVersionPlatform", () => {
  it.each([
    [undefined, "web"],
    ["", "web"],
    ["iPhone", "ios"],
    [" iPad ", "ios"],
    ["ios", "ios"],
    ["Android", "android"],
    ["tvOS", "tvos"],
    ["appletv", "tvos"],
    ["android-tv", "android-tv"],
    ["AndroidTV", "android-tv"],
    ["fire-tv", "fire-tv"],
    ["FireTV", "fire-tv"],
    ["wear", "web"],
    ["windows", "web"],
  ] as const)("maps %p to %s", (input, expected) => {
    expect(normalizeAppVersionPlatform(input)).toBe(expected);
  });

  it("round-trips every canonical platform", () => {
    for (const platform of APP_VERSION_PLATFORMS) {
      expect(normalizeAppVersionPlatform(platform)).toBe(platform);
    }
  });
});

describe("resolveAppVersionPlatform", () => {
  it("keeps phone and web builds on their OS row", () => {
    expect(resolveAppVersionPlatform("ios", { tv: false })).toBe("ios");
    expect(resolveAppVersionPlatform("android", { tv: false })).toBe("android");
    expect(resolveAppVersionPlatform("web", { tv: false })).toBe("web");
  });

  it("moves TV builds onto their own rows", () => {
    expect(resolveAppVersionPlatform("ios", { tv: true })).toBe("tvos");
    expect(resolveAppVersionPlatform("android", { tv: true })).toBe("android-tv");
    expect(resolveAppVersionPlatform("android", { tv: true, fireTv: true })).toBe("fire-tv");
  });

  it("never treats web as TV", () => {
    expect(resolveAppVersionPlatform("web", { tv: true })).toBe("web");
  });
});

describe("platform guards", () => {
  it("accepts only canonical platforms", () => {
    expect(isAppVersionPlatform("tvos")).toBe(true);
    expect(isAppVersionPlatform("android-tv")).toBe(true);
    expect(isAppVersionPlatform("wear")).toBe(false);
    expect(isAppVersionPlatform("iPhone")).toBe(false);
  });

  it("flags the TV rows", () => {
    expect(APP_VERSION_PLATFORMS.filter(isTvAppVersionPlatform)).toEqual([
      "tvos",
      "android-tv",
      "fire-tv",
    ]);
  });

  it("labels every platform", () => {
    expect(Object.keys(APP_VERSION_PLATFORM_LABELS).sort()).toEqual(
      [...APP_VERSION_PLATFORMS].sort(),
    );
  });
});
