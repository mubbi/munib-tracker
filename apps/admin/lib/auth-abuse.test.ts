import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_ABUSE_MAX_CHART_DAYS,
  abuseWindowLabel,
  fillDailyCounts,
  resolveAbuseWindow,
  shortDayLabel,
} from "./auth-abuse";

const NOW = new Date("2026-12-10T15:30:00Z");

describe("resolveAbuseWindow", () => {
  it("defaults to the last 7 UTC days", () => {
    const w = resolveAbuseWindow({}, NOW);
    expect(w.isDefault).toBe(true);
    expect(w.from).toEqual(new Date("2026-12-04T00:00:00Z"));
    expect(w.to).toEqual(NOW);
    expect(w.chartSince).toEqual(new Date("2026-12-04T00:00:00Z"));
    expect(w.chartDays).toBe(7);
  });

  it("uses the selected range for totals and chart (not ANDed with 7 days)", () => {
    const w = resolveAbuseWindow(
      { from: new Date("2026-10-01T00:00:00Z"), to: new Date("2026-10-30T23:59:59Z") },
      NOW,
    );
    expect(w.isDefault).toBe(false);
    expect(w.from).toEqual(new Date("2026-10-01T00:00:00Z"));
    expect(w.chartSince).toEqual(new Date("2026-10-01T00:00:00Z"));
    expect(w.chartDays).toBe(30);
  });

  it("caps the chart to its last days but keeps the full range for totals", () => {
    const from = new Date("2025-12-10T00:00:00Z");
    const w = resolveAbuseWindow({ from, to: NOW }, NOW);
    expect(w.from).toEqual(from);
    expect(w.chartDays).toBe(AUTH_ABUSE_MAX_CHART_DAYS);
  });

  it("runs a from-only range up to now", () => {
    const w = resolveAbuseWindow({ from: new Date("2026-12-08T09:00:00Z") }, NOW);
    expect(w).toEqual({
      from: new Date("2026-12-08T09:00:00Z"),
      to: NOW,
      chartSince: new Date("2026-12-08T00:00:00Z"),
      chartDays: 3,
      isDefault: false,
    });
  });

  it("shows at least one chart day when from is after to", () => {
    const w = resolveAbuseWindow(
      { from: new Date("2026-12-09T00:00:00Z"), to: new Date("2026-12-05T00:00:00Z") },
      NOW,
    );
    expect(w.chartDays).toBe(1);
  });

  describe("without an explicit now", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("defaults to the current clock", () => {
      vi.useFakeTimers({ now: NOW });
      expect(resolveAbuseWindow({})).toEqual(resolveAbuseWindow({}, NOW));
    });
  });

  it("charts the capped tail of an open-ended range", () => {
    const w = resolveAbuseWindow({ to: NOW }, NOW);
    expect(w.from).toBeUndefined();
    expect(w.chartDays).toBe(AUTH_ABUSE_MAX_CHART_DAYS);
  });
});

describe("fillDailyCounts", () => {
  it("zero-fills days without rows", () => {
    const since = new Date("2026-12-01T00:00:00Z");
    expect(fillDailyCounts([{ day: "2026-12-02", count: "4" }], since, 3)).toEqual([
      { day: "2026-12-01", count: 0 },
      { day: "2026-12-02", count: 4 },
      { day: "2026-12-03", count: 0 },
    ]);
  });

  it("reads a null count as zero", () => {
    const since = new Date("2026-12-01T00:00:00Z");
    expect(fillDailyCounts([{ day: "2026-12-01", count: null }], since, 1)).toEqual([
      { day: "2026-12-01", count: 0 },
    ]);
  });
});

describe("labels", () => {
  it("names the window", () => {
    expect(abuseWindowLabel(undefined, true)).toBe("last 7 days");
    expect(abuseWindowLabel("7d", false)).toBe("last 7 days");
    expect(abuseWindowLabel("30d", false)).toBe("last 30 days");
    expect(abuseWindowLabel("90d", false)).toBe("last 90 days");
    expect(abuseWindowLabel("365d", false)).toBe("last 12 months");
    expect(abuseWindowLabel("custom", false)).toBe("selected period");
  });

  it("formats UTC day keys", () => {
    expect(shortDayLabel("2026-12-03")).toBe("Dec 3");
  });
});
