import type { ParsedTimetable } from "@munib-tracker/shared/timetable-parser";

import {
  type DraftCell,
  type DraftRow,
  draftFromParsed,
  draftToImported,
  hasOutOfMonthRows,
  normaliseTypedTime,
  type ReviewDraft,
  reviewCounts,
  rowsForReview,
} from "./review";

const PERIOD = { year: 2026, month: 11 };

function parsedCell(prayer: string, value: string | null, needsReview = false) {
  return {
    prayer,
    kind: "iqamah",
    value,
    raw: value ?? "??",
    confidence: needsReview ? 0.4 : 1,
    flags: [],
    needsReview,
  };
}

function parsed(overrides: Partial<Record<keyof ParsedTimetable, unknown>> = {}): ParsedTimetable {
  return {
    layout: "daily",
    orientation: "columns",
    rows: [{ day: null, cells: [parsedCell("fajr", "06:30")] }],
    jumuah: [],
    monthHint: {},
    skewDegrees: 0,
    ...overrides,
  } as unknown as ParsedTimetable;
}

function cell(text: string, needsReview = false): DraftCell {
  return { text, needsReview, flags: [], raw: text, edited: false };
}

function row(day: number | null, times: Partial<Record<string, string>> = {}): DraftRow {
  return {
    day,
    cells: {
      fajr: cell(times.fajr ?? ""),
      dhuhr: cell(times.dhuhr ?? ""),
      asr: cell(times.asr ?? ""),
      maghrib: cell(times.maghrib ?? ""),
      isha: cell(times.isha ?? ""),
    },
  };
}

describe("draftFromParsed — cells and Jumu'ah", () => {
  it("leaves a cell the parser could not read empty, still to check", () => {
    const draft = draftFromParsed(
      parsed({ rows: [{ day: null, cells: [parsedCell("asr", null, true)] }] }),
    );
    expect(draft?.rows[0]?.cells.asr).toMatchObject({ text: "", needsReview: true, raw: "??" });
  });

  it("keeps the iqamah, else the khutbah, of at most three Jumu'ah slots", () => {
    const draft = draftFromParsed(
      parsed({
        jumuah: [
          { iqamahAt: "13:15", khutbahAt: "13:00" },
          { khutbahAt: "14:00" },
          {},
          { iqamahAt: "15:15" },
          { iqamahAt: "16:15" },
        ],
      }),
    );
    expect(draft?.jumuah).toEqual([
      { text: "13:15", kind: "iqamah" },
      { text: "14:00", kind: "khutbah" },
      { text: "15:15", kind: "iqamah" },
    ]);
  });

  it("asks for the date column with nothing chosen yet", () => {
    const draft = draftFromParsed(
      parsed({
        layout: "monthly",
        dateColumnAmbiguous: true,
        dateColumns: [
          { id: 0, header: null, first: 1, last: 30 },
          { id: 1, header: null, first: 12, last: 11 },
        ],
      }),
    );
    expect(draft?.dateQuestion).toEqual({
      columns: expect.arrayContaining([expect.objectContaining({ id: 1 })]),
      chosen: null,
    });
  });
});

describe("rowsForReview / reviewCounts", () => {
  it("puts rows with nothing to check after the flagged ones", () => {
    const flaggedRow = row(1, { fajr: "06:30" });
    flaggedRow.cells.isha = cell("19:00", true);
    const clean = row(2, { fajr: "06:31" });
    const draft: ReviewDraft = { layout: "monthly", rows: [clean, flaggedRow], jumuah: [] };
    expect(rowsForReview(draft)).toEqual({ flagged: [flaggedRow], rest: [clean] });
  });

  it("counts an unreadable Jumu'ah time as invalid", () => {
    const draft: ReviewDraft = {
      layout: "daily",
      rows: [row(null, { fajr: "06:30" })],
      jumuah: [
        { text: "1:15", kind: "iqamah" },
        { text: "noon", kind: "khutbah" },
      ],
    };
    expect(reviewCounts(draft)).toEqual({ filled: 1, toCheck: 0, invalid: 1, blocked: false });
  });
});

describe("draftToImported — what gets saved", () => {
  it("saves nothing for a daily draft without rows", () => {
    expect(draftToImported({ layout: "daily", rows: [], jumuah: [] }, PERIOD)).toEqual({});
  });

  it("skips undated and empty monthly rows", () => {
    const draft: ReviewDraft = {
      layout: "monthly",
      rows: [row(null, { fajr: "06:30" }), row(3), row(4, { isha: "7:15" })],
      jumuah: [],
    };
    expect(draftToImported(draft, PERIOD)).toEqual({
      monthly: { "2026-11-04": { isha: "19:15" } },
    });
  });

  it("saves khutbah-only slots as khutbah times and drops blank / invalid ones", () => {
    const draft: ReviewDraft = {
      layout: "daily",
      rows: [row(null)],
      jumuah: [
        { text: "12:45", kind: "khutbah" },
        { text: "", kind: "iqamah" },
        { text: "late", kind: "iqamah" },
        { text: "1:30", kind: "iqamah" },
      ],
    };
    expect(normaliseTypedTime("late", "jumuah")).toBeNull();
    expect(draftToImported(draft, PERIOD)).toEqual({
      jumuah: [{ khutbahAt: "12:45" }, { iqamahAt: "13:30" }],
    });
  });
});

describe("hasOutOfMonthRows", () => {
  it("never flags an undated row of a monthly sheet", () => {
    const draft: ReviewDraft = { layout: "monthly", rows: [row(null)], jumuah: [] };
    expect(hasOutOfMonthRows(draft, { year: 2026, month: 2 })).toBe(false);
  });
});
