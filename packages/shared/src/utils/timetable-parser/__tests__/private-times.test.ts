import { describe, expect, it } from "vitest";

import {
  type ParsedTimetable,
  type TimetableCell,
  type TimetableKind,
  type TimetablePrayer,
  type TimetableRow,
  timetableReviewStats,
  timetableToPrivateTimes,
} from "../index";

/**
 * `timetableToPrivateTimes` / `timetableReviewStats` over hand-built parse
 * results — the edge shapes (empty sheets, adhan-only rows, partial Jumu'ah
 * slots) a reviewed sheet can still have.
 */

const PERIOD = { year: 2026, month: 11 };

function cell(prayer: TimetablePrayer, kind: TimetableKind, value: string | null): TimetableCell {
  return {
    prayer,
    kind,
    value,
    raw: value ?? "",
    confidence: 0.95,
    flags: [],
    needsReview: !value,
  };
}

function parsedOf(overrides: Partial<ParsedTimetable>): ParsedTimetable {
  return {
    layout: "monthly",
    orientation: "columns",
    rows: [],
    jumuah: [],
    monthHint: {},
    skewDegrees: 0,
    ...overrides,
  };
}

const adhanOnly: TimetableRow = {
  day: 2,
  cells: [cell("fajr", "adhan", "05:10"), cell("dhuhr", "iqamah", null)],
};

describe.concurrent("timetableToPrivateTimes", () => {
  it("saves nothing from an empty daily sheet or one without iqamah times", () => {
    expect(timetableToPrivateTimes(parsedOf({ layout: "daily" }), PERIOD)).toEqual({});
    expect(
      timetableToPrivateTimes(parsedOf({ layout: "daily", rows: [adhanOnly] }), PERIOD),
    ).toEqual({});
  });

  it("skips undated and adhan-only monthly rows and dates wrapped rows in the next month", () => {
    const parsed = parsedOf({
      rows: [
        { day: null, cells: [cell("fajr", "iqamah", "05:30")] },
        adhanOnly,
        { day: 30, cells: [cell("isha", "iqamah", "19:00")] },
        { day: 1, monthOffset: 1, cells: [cell("isha", "iqamah", "19:05")] },
      ],
    });
    expect(timetableToPrivateTimes(parsed, PERIOD)).toEqual({
      monthly: {
        "2026-11-30": { isha: "19:00" },
        "2026-12-01": { isha: "19:05" },
      },
    });
    expect(
      timetableToPrivateTimes(parsedOf({ rows: [adhanOnly] }), PERIOD).monthly,
    ).toBeUndefined();
  });

  it("keeps only Jumu'ah slots from a sheet with no prayer layout, dropping empty slots", () => {
    const parsed = parsedOf({
      layout: "none",
      orientation: null,
      rows: [{ day: 1, cells: [cell("fajr", "iqamah", "05:30")] }],
      jumuah: [
        { iqamahAt: "13:30", confidence: 0.9, needsReview: false },
        { confidence: 0.4, needsReview: true },
        { khutbahAt: "12:45", confidence: 0.9, needsReview: false },
      ],
    });
    expect(timetableToPrivateTimes(parsed, PERIOD)).toEqual({
      jumuah: [{ iqamahAt: "13:30" }, { khutbahAt: "12:45" }],
    });
  });
});

describe.concurrent("timetableReviewStats", () => {
  it("counts cells, filled values and flagged cells", () => {
    const parsed = parsedOf({
      rows: [adhanOnly, { day: 3, cells: [cell("isha", "iqamah", "19:00")] }],
    });
    expect(timetableReviewStats(parsed)).toEqual({ cells: 3, filled: 2, needsReview: 1 });
  });
});
