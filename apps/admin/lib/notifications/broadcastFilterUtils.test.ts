import { describe, expect, it } from "vitest";
import {
  countActiveBroadcastFilters,
  formatBroadcastFilterSummary,
  pushTokenFilterValues,
} from "./broadcastFilterUtils";

describe("countActiveBroadcastFilters", () => {
  it("returns zero for empty filters", () => {
    expect(countActiveBroadcastFilters({})).toBe(0);
  });

  it("counts each active filter dimension once", () => {
    expect(
      countActiveBroadcastFilters({
        platforms: ["ios", "android"],
        locales: ["en", "ar"],
        activeWithinDays: 30,
        inactiveForDays: 90,
      }),
    ).toBe(4);
  });

  it("ignores empty arrays", () => {
    expect(countActiveBroadcastFilters({ platforms: [], locales: ["en"] })).toBe(1);
  });
});

describe("formatBroadcastFilterSummary", () => {
  it("returns empty array when no filters", () => {
    expect(formatBroadcastFilterSummary({})).toEqual([]);
  });

  it("formats all filter dimensions", () => {
    expect(
      formatBroadcastFilterSummary({
        platforms: ["ios", "web"],
        locales: ["en", "ur"],
        activeWithinDays: 14,
        inactiveForDays: 60,
      }),
    ).toEqual([
      "Platforms: iOS, Web",
      "Languages: en, ur",
      "Active within 14 days",
      "Inactive for 60+ days",
    ]);
  });

  it("shows an unlabelled stored platform as-is", () => {
    expect(formatBroadcastFilterSummary({ platforms: ["ios", "tvos" as never] })).toEqual([
      "Platforms: iOS, tvos",
    ]);
  });
});

describe("pushTokenFilterValues", () => {
  it("is unconstrained without platform / language filters", () => {
    expect(pushTokenFilterValues({ activeWithinDays: 7 })).toEqual({ platforms: [], locales: [] });
  });

  it("keeps known platforms and trimmed, de-duplicated locales", () => {
    expect(
      pushTokenFilterValues({
        platforms: ["ios", "tvos" as never, "ios"],
        locales: [" ar ", "", "ar", "en"],
      }),
    ).toEqual({ platforms: ["ios"], locales: ["ar", "en"] });
  });
});
