import { describe, expect, it } from "vitest";
import {
  breakdownBars,
  fillReportFlow,
  formatContentKey,
  parseContentKey,
  toSeconds,
} from "./report-insights";

describe("content keys", () => {
  it("round-trips kinds and ids that contain colons", () => {
    const key = formatContentKey("quran_ayah", "2:255");
    expect(key).toBe("quran_ayah:2:255");
    expect(parseContentKey(key)).toEqual({ kind: "quran_ayah", contentId: "2:255" });
    expect(parseContentKey("  dua:morning-1 ")).toEqual({ kind: "dua", contentId: "morning-1" });
  });

  it.each([
    [undefined],
    [""],
    ["dua"],
    [":abc"],
    ["dua:"],
    ["Dua:x"],
    ["du a:x"],
    [`dua:${"x".repeat(201)}`],
  ])("ignores a malformed key %j", (raw) => {
    expect(parseContentKey(raw)).toBeUndefined();
  });
});

describe("breakdownBars", () => {
  it("labels, drops zeros, sorts most first and names the missing key", () => {
    expect(
      breakdownBars(
        [
          { key: "dua", count: "2" },
          { key: null, count: 3 },
          { key: "hadith", count: 0 },
          { key: "quran_ayah", count: 2 },
        ],
        (k) => k.toUpperCase(),
      ),
    ).toEqual([
      { label: "Unknown", value: 3 },
      { label: "DUA", value: 2 },
      { label: "QURAN_AYAH", value: 2 },
    ]);
  });
});

describe("fillReportFlow", () => {
  it("zero-fills each Monday from `since`", () => {
    const since = new Date("2026-12-07T00:00:00Z");
    expect(
      fillReportFlow(
        [{ week: "2026-12-14", count: "4" }],
        [{ week: "2026-12-07", count: 1 }],
        since,
        3,
      ),
    ).toEqual([
      { week: "2026-12-07", opened: 0, resolved: 1 },
      { week: "2026-12-14", opened: 4, resolved: 0 },
      { week: "2026-12-21", opened: 0, resolved: 0 },
    ]);
  });
});

describe("toSeconds", () => {
  it("parses numeric percentile output and rejects junk", () => {
    expect(toSeconds("3600.5")).toBe(3600.5);
    expect(toSeconds(0)).toBe(0);
    expect(toSeconds(null)).toBeNull();
    expect(toSeconds("abc")).toBeNull();
    expect(toSeconds(-1)).toBeNull();
  });
});
