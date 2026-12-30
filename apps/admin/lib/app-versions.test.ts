import { describe, expect, it } from "vitest";
import {
  compareAppVersions,
  describeAppVersionGate,
  isAppVersionOrderValid,
  isValidAppVersion,
  listAppVersionSlots,
} from "./app-versions";

describe("compareAppVersions", () => {
  it("compares numerically, not lexically", () => {
    expect(compareAppVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareAppVersions("1.8.4", "2.0.0")).toBeLessThan(0);
    expect(compareAppVersions(" 1.2.3 ", "1.2.3")).toBe(0);
  });
});

describe("isAppVersionOrderValid (minHard ≤ minSoft ≤ latest)", () => {
  it("accepts a coherent gate, including equal versions", () => {
    expect(isAppVersionOrderValid("1.8.4", "1.8.0", "1.5.0")).toBe(true);
    expect(isAppVersionOrderValid("1.8.4", "1.8.4", "1.8.4")).toBe(true);
  });

  it("rejects a hard minimum above the latest build (would block every client)", () => {
    expect(isAppVersionOrderValid("1.8.4", "1.8.0", "2.0.0")).toBe(false);
  });

  it("rejects a soft minimum above latest or below the hard minimum", () => {
    expect(isAppVersionOrderValid("1.8.4", "1.9.0", "1.0.0")).toBe(false);
    expect(isAppVersionOrderValid("1.8.4", "1.2.0", "1.3.0")).toBe(false);
  });

  it("keeps the x.y.z format check separate", () => {
    expect(isValidAppVersion("1.2")).toBe(false);
    expect(isValidAppVersion("1.2.3")).toBe(true);
  });
});

describe("listAppVersionSlots", () => {
  it("lists every platform in display order and flags the missing ones", () => {
    const slots = listAppVersionSlots([{ platform: "tvos" }, { platform: "ios" }]);
    expect(slots.map((s) => s.platform)).toEqual([
      "ios",
      "android",
      "web",
      "tvos",
      "android-tv",
      "fire-tv",
    ]);
    expect(slots.filter((s) => s.row == null).map((s) => s.platform)).toEqual([
      "android",
      "web",
      "android-tv",
      "fire-tv",
    ]);
  });

  it("drops rows for platforms the app no longer supports", () => {
    expect(listAppVersionSlots([{ platform: "wear" }]).every((s) => s.row == null)).toBe(true);
  });
});

describe("describeAppVersionGate", () => {
  it("splits a gate into blocked, every-launch and once-only bands", () => {
    expect(
      describeAppVersionGate({
        latestVersion: "1.9.0",
        minSoftVersion: "1.8.0",
        minHardVersion: "1.5.0",
      }),
    ).toEqual({ blocksBelow: "1.5.0", repromptsBelow: "1.8.0", promptsOnceBelow: "1.9.0" });
  });

  it("drops empty bands", () => {
    expect(
      describeAppVersionGate({
        latestVersion: "1.9.0",
        minSoftVersion: "1.9.0",
        minHardVersion: "1.9.0",
      }),
    ).toEqual({ blocksBelow: "1.9.0", repromptsBelow: null, promptsOnceBelow: null });
  });
});
