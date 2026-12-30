import { describe, expect, it } from "vitest";
import {
  devicesBelow,
  summarizeInstalledVersions,
  topVersions,
  VERSION_BREAKDOWN_LIMIT,
} from "./installed-versions";

const gate = { latestVersion: "1.9.0", minSoftVersion: "1.8.0", minHardVersion: "1.5.0" };

describe("devicesBelow", () => {
  const versions = [
    { version: "1.10.0", devices: 4 },
    { version: "1.8.2", devices: 3 },
    { version: "1.4.9", devices: 2 },
    { version: "dev", devices: 9 },
  ];

  it("compares numerically and skips malformed versions", () => {
    expect(devicesBelow(versions, "1.9.0")).toBe(5);
    expect(devicesBelow(versions, "1.5.0")).toBe(2);
    expect(devicesBelow(versions, "nope")).toBe(0);
  });
});

describe("summarizeInstalledVersions", () => {
  it("returns every platform, newest version first, with the gate impact", () => {
    const summary = summarizeInstalledVersions(
      [
        { platform: "ios", version: "1.8.0", devices: 2 },
        { platform: "ios", version: "1.10.0", devices: 5 },
        { platform: "ios", version: " 1.8.0", devices: 1 },
        { platform: "ios", version: "beta", devices: 1 },
        { platform: "android", version: "1.4.0", devices: 3 },
        { platform: "symbian", version: "1.0.0", devices: 7 },
      ],
      [
        { platform: "ios", row: gate },
        { platform: "android", row: gate },
        { platform: "web", row: null },
      ],
    );
    expect(summary.map((s) => s.platform)).toEqual([
      "ios",
      "android",
      "web",
      "tvos",
      "android-tv",
      "fire-tv",
    ]);
    const ios = summary[0];
    expect(ios?.versions).toEqual([
      { version: "1.10.0", devices: 5 },
      { version: "1.8.0", devices: 3 },
      { version: "beta", devices: 1 },
    ]);
    expect(ios).toMatchObject({ total: 9, belowHard: 0, belowSoft: 0, belowLatest: 3 });
    expect(summary[1]).toMatchObject({ total: 3, belowHard: 3, belowSoft: 3, belowLatest: 3 });
    expect(summary[2]).toMatchObject({ total: 0, belowHard: null, belowLatest: null });
  });

  it("sorts malformed versions last, alphabetically, and skips empty rows", () => {
    const [ios] = summarizeInstalledVersions(
      [
        { platform: "ios", version: "nightly", devices: 1 },
        { platform: "ios", version: "beta", devices: 2 },
        { platform: "ios", version: "2.0.0", devices: 1 },
        { platform: "ios", version: "alpha", devices: 1 },
        { platform: "ios", version: "1.0.0", devices: 4 },
        { platform: "ios", version: "3.0.0", devices: 0 },
      ],
      [],
    );
    expect(ios?.versions.map((v) => v.version)).toEqual([
      "2.0.0",
      "1.0.0",
      "alpha",
      "beta",
      "nightly",
    ]);
    expect(ios).toMatchObject({ total: 9, belowHard: null, belowSoft: null, belowLatest: null });
  });
});

describe("topVersions", () => {
  it("uses the default breakdown limit", () => {
    const versions = Array.from({ length: VERSION_BREAKDOWN_LIMIT + 2 }, (_, i) => ({
      version: `1.${i}.0`,
      devices: 1,
    }));
    const top = topVersions(versions);
    expect(top).toHaveLength(VERSION_BREAKDOWN_LIMIT + 1);
    expect(top.at(-1)).toEqual({ version: "Other", devices: 2 });
  });

  it("folds the tail into Other", () => {
    const versions = [1, 2, 3, 4].map((n) => ({ version: `1.${n}.0`, devices: n }));
    expect(topVersions(versions, 2)).toEqual([
      { version: "1.1.0", devices: 1 },
      { version: "1.2.0", devices: 2 },
      { version: "Other", devices: 7 },
    ]);
    expect(topVersions(versions, 4)).toHaveLength(4);
  });
});
