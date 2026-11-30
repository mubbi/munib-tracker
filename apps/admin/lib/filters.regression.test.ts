import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DATE_PRESETS } from "./filter-options";
import { resolveDateRange } from "./filters";

/**
 * Regression: "365d" is a DATE_PRESETS entry, but resolveDateRange only knew
 * 7d / 30d / 90d, so `?period=365d` silently resolved to "no date range".
 */
describe("resolveDateRange presets", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 30, 15, 45));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves 365d to a year back from local midnight", () => {
    const range = resolveDateRange("365d", undefined, undefined);
    expect(range.preset).toBe("365d");
    expect(range.from).toEqual(new Date(2025, 10, 30, 0, 0, 0, 0));
    expect(range.to).toEqual(new Date(2026, 10, 30, 15, 45));
  });

  it("resolves every rolling preset to a range", () => {
    for (const preset of DATE_PRESETS.filter((p) => p !== "custom")) {
      const range = resolveDateRange(preset, undefined, undefined);
      expect(range.preset, preset).toBe(preset);
      expect(range.from, preset).toBeInstanceOf(Date);
      expect(range.to, preset).toBeInstanceOf(Date);
    }
  });

  it("still ignores custom and unknown periods", () => {
    expect(resolveDateRange("custom", undefined, undefined)).toEqual({});
    expect(resolveDateRange("12d", undefined, undefined)).toEqual({});
  });
});
