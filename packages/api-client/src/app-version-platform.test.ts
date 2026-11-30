import { describe, expect, it } from "vitest";
import { normalizeAppPlatform } from "./app-version-platform";

describe("normalizeAppPlatform", () => {
  it("defaults to web when no platform is given", () => {
    expect(normalizeAppPlatform(undefined)).toBe("web");
    expect(normalizeAppPlatform("")).toBe("web");
  });

  it.each(["ios", "iPhone", " IPAD "])("maps %j to ios", (platform) => {
    expect(normalizeAppPlatform(platform)).toBe("ios");
  });

  it("maps android case-insensitively after trimming", () => {
    expect(normalizeAppPlatform(" Android ")).toBe("android");
  });

  it.each(["web", "windows", "tvos", "   "])("treats %j as web", (platform) => {
    expect(normalizeAppPlatform(platform)).toBe("web");
  });
});
