import { describe, expect, it, vi } from "vitest";

import {
  type ParsedTimetable,
  parseTimetable,
  type TimetableCell,
  type TimetableKind,
  type TimetablePrayer,
} from "../index";
import type { Line } from "./fixture-builder";
import { grid, NOV, NOV_DAYS, sheetOf } from "./fixtures";

/**
 * Board / strip / grid shapes the fixture sheets don't reach: inline and glued
 * qualifiers, extra or repeated times, 24-hour Jumu'ah slots, calculated-time
 * gaps, and odd column headers.
 */

const REFERENCE = { referenceDate: NOV };

/** A board line: a label (or any text) at x = 40, then cells every 110 px from x = 150. */
function line(...cells: string[]): Line {
  return cells.map((text, i): [number, string] => [i === 0 ? 40 : 40 + i * 110, text]);
}

function cellOf(
  parsed: ParsedTimetable,
  prayer: TimetablePrayer,
  kind: TimetableKind,
  row = 0,
): TimetableCell | undefined {
  return parsed.rows[row]?.cells.find((c) => c.prayer === prayer && c.kind === kind);
}

const timeOf = (parsed: ParsedTimetable, prayer: TimetablePrayer, kind: TimetableKind) =>
  cellOf(parsed, prayer, kind)?.value ?? null;

/** Daily board mixing inline, glued and missing qualifiers. */
const MIXED_BOARD = sheetOf([
  line("Fajr", "Begins", "5:10", "5:30"),
  line("Sunrise", "6:50", "7:05"),
  line("Dhuhr", "11:50", "Jamaat", "12:10"),
  line("Asr-Begins", "3:15"),
  line("Maghrib", "4:20", "4:25", "4:40"),
  line("Isha", "7:00"),
  line("Fajr", "6:00"),
  line("Jumuah", "Khutbah", "12:30", "Iqamah", "13:15"),
  line("Jumuah", "Khutbah", "1:30"),
]);

describe("daily boards — qualifiers per line", () => {
  const parsed = parseTimetable(MIXED_BOARD, REFERENCE);

  it("reads inline qualifiers, inferring the unmarked time from what is already used", () => {
    expect(parsed.layout).toBe("daily");
    expect(parsed.orientation).toBe("rows");
    // "Begins 5:10 5:30": the second time has no qualifier ⇒ the iqamah.
    expect(timeOf(parsed, "fajr", "adhan")).toBe("05:10");
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({ value: "05:30", confidence: 0.85 });
    // "11:50 Jamaat 12:10": the first time has no qualifier yet ⇒ the adhan (11:50 AM).
    expect(timeOf(parsed, "dhuhr", "adhan")).toBe("11:50");
    expect(timeOf(parsed, "dhuhr", "iqamah")).toBe("12:10");
  });

  it("takes the kind from a label glued to its qualifier", () => {
    expect(cellOf(parsed, "asr", "adhan")).toMatchObject({ value: "15:15", confidence: 0.95 });
    expect(cellOf(parsed, "asr", "iqamah")).toMatchObject({ value: null, flags: ["missing"] });
  });

  it("keeps the first two of three unlabelled times and the first line of a repeated prayer", () => {
    expect(timeOf(parsed, "maghrib", "adhan")).toBe("16:20");
    expect(timeOf(parsed, "maghrib", "iqamah")).toBe("16:25");
    const raws = parsed.rows[0]?.cells.map((c) => c.raw);
    expect(raws).not.toContain("4:40");
    expect(raws).not.toContain("6:00");
    expect(cellOf(parsed, "isha", "iqamah")?.flags).toContain("kindAssumed");
  });

  it("keeps the first of two Sunrise times (Sunrise is only ever a start time)", () => {
    expect(cellOf(parsed, "sunrise", "adhan")).toMatchObject({ value: "06:50", raw: "6:50" });
    expect(parsed.rows[0]?.cells.filter((c) => c.prayer === "sunrise")).toHaveLength(1);
  });

  it("reads a noon khutbah and a 24-hour iqamah into one Jumu'ah slot, and a lone khutbah", () => {
    expect(parsed.jumuah).toEqual([
      { khutbahAt: "12:30", iqamahAt: "13:15", confidence: 0.95, needsReview: false },
      { khutbahAt: "13:30", confidence: 0.95, needsReview: false },
    ]);
  });
});

describe("daily boards — column qualifiers", () => {
  it("falls back to begins / iqamah order when two times sit under the same qualifier", () => {
    const parsed = parseTimetable(
      sheetOf([
        [[480, "Jamaat"]],
        line("Fajr", "", "5:10", "", "5:30"),
        line("Dhuhr", "", "12:10", "", "12:45"),
        line("Asr", "", "3:00", "", "3:30"),
      ]),
      REFERENCE,
    );
    expect(cellOf(parsed, "fajr", "adhan")).toMatchObject({ value: "05:10", confidence: 0.85 });
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({ value: "05:30", confidence: 0.85 });
    expect(timeOf(parsed, "asr", "iqamah")).toBe("15:30");
  });
});

describe("calculated times", () => {
  it("ignores a day the calculator has no times for", () => {
    const calculated = vi.fn(() => undefined);
    const parsed = parseTimetable(MIXED_BOARD, { ...REFERENCE, calculated });
    expect(calculated).toHaveBeenCalledWith("2026-11-24");
    expect(parsed.rows).toEqual(parseTimetable(MIXED_BOARD, REFERENCE).rows);
  });

  it("never asks the calculator without a reference date", () => {
    const calculated = vi.fn(() => ({ fajr: "05:12" }));
    const parsed = parseTimetable(MIXED_BOARD, { calculated });
    expect(calculated).not.toHaveBeenCalled();
    expect(cellOf(parsed, "fajr", "adhan")?.flags).toEqual([]);
  });
});

describe("daily boards — a khutbah-glued prayer label", () => {
  it("gives no column kind, so the line's two times read in begins / iqamah order", () => {
    const parsed = parseTimetable(
      sheetOf([
        line("Fajr", "5:10", "5:30"),
        line("Dhuhr-Khutbah", "12:30", "12:45"),
        line("Asr", "3:00", "3:30"),
      ]),
      REFERENCE,
    );
    expect(cellOf(parsed, "dhuhr", "adhan")).toMatchObject({ value: "12:30", confidence: 0.9 });
    expect(cellOf(parsed, "dhuhr", "iqamah")).toMatchObject({ value: "12:45", confidence: 0.9 });
    expect(parsed.jumuah).toEqual([]);
  });
});

// ── One prayer per column ───────────────────────────────────────────────────

/** Cells at explicit x positions (columns layouts). */
const at = (...cells: Array<[number, string]>): Line => cells;

/** Five prayers' begins / iqamah times for a daily strip. */
const STRIP_TIMES = [
  "5:10",
  "5:30",
  "12:10",
  "12:45",
  "3:00",
  "3:30",
  "4:20",
  "4:25",
  "6:00",
  "7:00",
];
const STRIP_PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];

describe("daily strips — column headers", () => {
  it("pairs a prayer's two columns by the one qualifier read, or by order without any", () => {
    // Columns at 200/280, 400/480 … — each label centred over its pair.
    const xs = STRIP_PRAYERS.flatMap((_, i) => [200 + i * 200, 280 + i * 200]);
    const parsed = parseTimetable(
      sheetOf([
        at(...STRIP_PRAYERS.map((p, i): [number, string] => [240 + i * 200 - p.length * 7, p])),
        // Only Fajr's iqamah and Asr's begins columns carry a qualifier.
        at([280 - 42, "Jamaat"], [600 - 42, "Begins"]),
        at(...STRIP_TIMES.map((t, i): [number, string] => [(xs[i] ?? 0) - 28, t])),
      ]),
      REFERENCE,
    );
    expect(parsed).toMatchObject({ layout: "daily", orientation: "columns" });
    // Fajr: the unqualified column is the other kind (begins).
    expect(cellOf(parsed, "fajr", "adhan")).toMatchObject({ value: "05:10", confidence: 0.9 });
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({ value: "05:30", confidence: 0.95 });
    // Asr: the unqualified column is the iqamah.
    expect(cellOf(parsed, "asr", "adhan")).toMatchObject({ value: "15:00", confidence: 0.95 });
    expect(cellOf(parsed, "asr", "iqamah")).toMatchObject({ value: "15:30", confidence: 0.9 });
    // Dhuhr / Isha: no qualifier at all ⇒ begins then iqamah.
    expect(timeOf(parsed, "dhuhr", "adhan")).toBe("12:10");
    expect(timeOf(parsed, "isha", "iqamah")).toBe("19:00");
  });

  it("reads glued headers as qualified columns and keeps one Sunrise column", () => {
    const heads = ["Fajr-Begins", "Fajr-Jamaat", "Sunrise", "", "Dhuhr-Begins", "Dhuhr-Jamaat"];
    const values = ["5:10", "5:30", "6:50", "7:05", "12:10", "12:45"];
    const x = (i: number) => 200 + i * 200;
    const parsed = parseTimetable(
      sheetOf([
        // "Sunrise" sits between its column and an unreadable (Ishraq) one.
        at(
          ...heads.flatMap(
            (h, i): Array<[number, string]> =>
              h ? [[(h === "Sunrise" ? 680 : x(i)) - h.length * 7, h]] : [],
          ),
        ),
        at(...values.map((v, i): [number, string] => [x(i) - 28, v])),
      ]),
      REFERENCE,
    );
    expect(cellOf(parsed, "fajr", "adhan")).toMatchObject({ value: "05:10", confidence: 0.95 });
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({ value: "05:30", confidence: 0.95 });
    expect(cellOf(parsed, "sunrise", "adhan")).toMatchObject({ value: "06:50", flags: [] });
    expect(timeOf(parsed, "dhuhr", "iqamah")).toBe("12:45");
    expect(parsed.rows[0]?.cells.some((c) => c.raw === "7:05")).toBe(false);
  });

  it("keeps the qualified pair under a label over three columns and flags it", () => {
    const parsed = parseTimetable(
      sheetOf([
        at([400 - 49, "Maghrib"]),
        at([300 - 42, "Begins"], [400 - 42, "Jamaat"]),
        at([300 - 28, "4:20"], [400 - 28, "4:25"], [500 - 28, "6:00"]),
      ]),
      REFERENCE,
    );
    for (const [kind, value] of [
      ["adhan", "16:20"],
      ["iqamah", "16:25"],
    ] as const) {
      expect(cellOf(parsed, "maghrib", kind)).toMatchObject({ value, confidence: 0.6 });
      expect(cellOf(parsed, "maghrib", kind)?.flags).toContain("columnUnclear");
    }
    expect(parsed.rows[0]?.cells.some((c) => c.raw === "6:00")).toBe(false);
  });

  it("reads two unlabelled rows under single-column headers as begins then iqamah", () => {
    const x = (i: number) => 200 + i * 150;
    const parsed = parseTimetable(
      sheetOf([
        at(...STRIP_PRAYERS.map((p, i): [number, string] => [x(i) - p.length * 7, p])),
        at(
          ...STRIP_TIMES.filter((_, i) => i % 2 === 0).map((t, i): [number, string] => [
            x(i) - 28,
            t,
          ]),
        ),
        at(
          ...STRIP_TIMES.filter((_, i) => i % 2 === 1).map((t, i): [number, string] => [
            x(i) - 28,
            t,
          ]),
        ),
      ]),
      REFERENCE,
    );
    expect(parsed.rows).toHaveLength(1);
    expect(cellOf(parsed, "fajr", "adhan")).toMatchObject({ value: "05:10", confidence: 0.75 });
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({ value: "05:30", needsReview: true });
    expect(cellOf(parsed, "isha", "iqamah")?.flags).toEqual(["lowConfidence"]);
  });
});

describe("daily strips — begins-only and undated", () => {
  const x = (i: number) => 200 + i * 150;
  const begins = STRIP_TIMES.filter((_, i) => i % 2 === 0);
  const STRIP = sheetOf([
    at(...STRIP_PRAYERS.map((p, i): [number, string] => [x(i) - p.length * 7, p])),
    at(...begins.map((t, i): [number, string] => [x(i) - 28, t])),
  ]);

  it("reads one unlabelled row that tracks the calculated Adhan as start times only", () => {
    const calculated = () => ({
      fajr: "05:10",
      dhuhr: "12:10",
      asr: "15:00",
      maghrib: "16:20",
      isha: "18:00",
    });
    const parsed = parseTimetable(STRIP, { ...REFERENCE, calculated });
    expect(parsed.beginsOnly).toBe(true);
    expect(parsed.rows[0]?.cells.map((c) => [c.prayer, c.kind, c.value])).toEqual([
      ["fajr", "adhan", "05:10"],
      ["dhuhr", "adhan", "12:10"],
      ["asr", "adhan", "15:00"],
      ["maghrib", "adhan", "16:20"],
      ["isha", "adhan", "18:00"],
    ]);
  });

  it("never asks the calculator for a daily strip without a reference date", () => {
    const calculated = vi.fn(() => ({}));
    const parsed = parseTimetable(STRIP, { calculated });
    expect(calculated).not.toHaveBeenCalled();
    expect(parsed.beginsOnly).toBeUndefined();
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({
      value: "05:10",
      flags: ["kindAssumed", "lowConfidence"],
    });
  });
});

// ── Monthly grids ───────────────────────────────────────────────────────────

const TEN_DAYS = NOV_DAYS.slice(0, 10);
/** `grid` lines: [title?] head1, head2, then one line per day (Date at x = 30, Day at x = 100). */
const GRID = grid(TEN_DAYS, "12");
const HEADER_LINES = 2;

/** Rewrites each day line's cells; `fn` returns the replacement cells for that line. */
function mapDays(lines: Line[], fn: (cells: Line, day: number) => Line): Line[] {
  return lines.map((cells, i) => (i < HEADER_LINES ? cells : fn(cells, i - HEADER_LINES)));
}

const rowDays = (parsed: ParsedTimetable) => parsed.rows.map((r) => r.day);

/** The grid without its "Date" header word: day columns are told apart by their values only. */
const UNHEADED_GRID = GRID.map((cells, i) =>
  i === 0 ? cells.filter(([, t]) => t !== "Date") : cells,
);

describe("monthly grids — date columns", () => {
  it("numbers rows from 1 when the grid has no date column, and reads a Jumu'ah footnote", () => {
    const lines = mapDays(GRID, (cells) => cells.filter(([x]) => x !== 30 && x !== 100));
    const parsed = parseTimetable(
      sheetOf([...lines, line("Jumuah", "1:15", "2:00")], { lineGap: 34 }),
      {
        year: 2026,
        month: 11,
      },
    );
    expect(parsed.layout).toBe("monthly");
    expect(parsed.dateColumns).toBeUndefined();
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parsed.rows.every((r) => r.dayInferred)).toBe(true);
    expect(parsed.jumuah.map((j) => j.iqamahAt)).toEqual(["13:15", "14:00"]);
  });

  it("asks which column dates the rows when only a Hijri column has day numbers", () => {
    const hijri = grid(TEN_DAYS, "12", { hijri: 1 });
    const lines = mapDays(hijri, (cells) => cells.filter(([x]) => x !== 30));
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { year: 2026, month: 11 });
    expect(parsed.dateColumnAmbiguous).toBe(true);
    expect(parsed.dateColumn).toBeNull();
    expect(parsed.dateColumns).toEqual([{ id: 0, header: "hijri", first: 1, last: 10 }]);
    expect(parsed.rows.every((r) => r.dayInferred)).toBe(true);
  });

  it("prefers a column that can be a Gregorian date over a better-scored one that can't", () => {
    // Left: 1–10 with days 1 and 8 unreadable. Right of the times: 24–27 then
    // 1–6 (a drop from 27 can't be a month end).
    const right = [24, 25, 26, 27, 1, 2, 3, 4, 5, 6];
    const lines = mapDays(UNHEADED_GRID, (cells, d) => [
      ...cells.filter(([x]) => !(x === 30 && (d === 0 || d === 7))),
      [1400, String(right[d])],
    ]);
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { year: 2026, month: 11 });
    expect(parsed.dateColumnAmbiguous).toBe(false);
    const left = parsed.dateColumns?.find((c) => c.last === 10);
    expect(parsed.dateColumn).toBe(left?.id);
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(left?.first).toBe(2);
    expect(parsed.rows.map((r) => r.dayInferred ?? false)).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => d === 0 || d === 7),
    );
  });

  it("does not ask when two date columns read the same days", () => {
    const lines = mapDays(UNHEADED_GRID, (cells, d) => [...cells, [1400, String(d + 1)]]);
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { year: 2026, month: 11 });
    expect(parsed.dateColumns).toHaveLength(2);
    expect(parsed.dateColumnAmbiguous).toBe(false);
    expect(parsed.dateColumn).toBe(0);
  });

  it("asks when two unheaded columns count different days, suggesting the earlier days", () => {
    const lines = mapDays(UNHEADED_GRID, (cells, d) => [...cells, [1400, String(d + 11)]]);
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { year: 2026, month: 11 });
    expect(parsed.dateColumnAmbiguous).toBe(true);
    expect(parsed.dateColumns?.find((c) => c.id === parsed.dateColumn)?.first).toBe(1);
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("ignores a column of numbers that never counts up", () => {
    const lines = mapDays(GRID, (cells) =>
      cells.map(([x, t]): [number, string] => [x, x === 30 ? "4" : t]),
    );
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { year: 2026, month: 11 });
    expect(parsed.layout).toBe("monthly");
    expect(parsed.dateColumns).toBeUndefined();
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parsed.rows.every((r) => r.dayInferred)).toBe(true);
  });

  it("reads a Jumu'ah column once, not once per day, keeping its best read", () => {
    const x = 1400;
    const lines = GRID.map(
      (cells, i): Line =>
        i === 0 ? [...cells, [x - 21, "Jumuah"]] : i === 1 ? cells : [...cells, [x - 28, "1:30"]],
    );
    // The first day's Jumu'ah cell is a poor read.
    let reads = 0;
    const conf = (text: string) => (text === "1:30" && reads++ === 0 ? 0.5 : 0.95);
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34, conf }), {
      year: 2026,
      month: 11,
    });
    expect(parsed.jumuah).toEqual([{ iqamahAt: "13:30", confidence: 0.95, needsReview: false }]);
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("dates rows without a month or year, skipping calculated checks", () => {
    const calculated = vi.fn(() => ({}));
    const lines = mapDays(GRID, (cells, d) =>
      // Day 2's Sunrise cell is unreadable.
      d === 1 ? cells.filter(([x]) => x !== 230 + 2 * 100 + 35 - 28) : cells,
    );
    const parsed = parseTimetable(sheetOf(lines, { lineGap: 34 }), { calculated });
    expect(parsed.layout).toBe("monthly");
    expect(rowDays(parsed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(calculated).not.toHaveBeenCalled();
    expect(cellOf(parsed, "sunrise", "adhan", 1)).toMatchObject({
      value: null,
      flags: ["missing"],
    });
  });

  it("maps a headerless 11-column grid by count, flagging the guessed columns", () => {
    const parsed = parseTimetable(sheetOf(GRID.slice(HEADER_LINES), { lineGap: 34 }), {
      year: 2026,
      month: 11,
    });
    expect(parsed.layout).toBe("monthly");
    const first = TEN_DAYS[0];
    const fajr = cellOf(parsed, "fajr", "iqamah");
    expect(fajr).toMatchObject({ value: first?.fajr?.iqamah, confidence: 0.7, needsReview: true });
    expect(fajr?.flags).not.toContain("kindAssumed");
    expect(timeOf(parsed, "isha", "adhan")).toBe(first?.isha?.adhan);
  });
});

// ── Unlabelled stacks (LED boards) ──────────────────────────────────────────

/** A board line: an (often unreadable) label at x = 40 and the time at x = 200. */
const led = (label: string, ...cells: Array<[number, string]>): Line => [[40, label], ...cells];
const at200 = (time: string): [number, string] => [200, time];

describe("LED stacks — anchors, gaps and Jumu'ah", () => {
  it("anchors the stack on the labels it can read and reads a Sunrise line", () => {
    const parsed = parseTimetable(
      sheetOf([
        led("Fajr", at200("5:00")),
        led("wi", at200("6:45")),
        led("ka", at200("12:30")),
        led("Asr", at200("3:15")),
        led("#2", at200("4:20")),
        led("xx", at200("6:00")),
      ]),
    );
    expect(parsed).toMatchObject({ layout: "daily", orientation: "rows" });
    // Lines whose label was read are anchored: no columnUnclear, higher layout confidence.
    expect(cellOf(parsed, "fajr", "iqamah")).toMatchObject({
      value: "05:00",
      confidence: 0.75,
      flags: ["kindAssumed", "lowConfidence"],
    });
    expect(cellOf(parsed, "asr", "iqamah")).toMatchObject({ value: "15:15", confidence: 0.75 });
    expect(cellOf(parsed, "dhuhr", "iqamah")).toMatchObject({
      value: "12:30",
      confidence: 0.6,
      flags: ["kindAssumed", "columnUnclear", "lowConfidence"],
    });
    // Sunrise is always a start time, never an assumed iqamah.
    expect(cellOf(parsed, "sunrise", "adhan")).toMatchObject({
      value: "06:45",
      flags: ["columnUnclear", "lowConfidence"],
    });
    expect(timeOf(parsed, "isha", "iqamah")).toBe("18:00");
  });

  it("keeps a skipped line as a gap in a seven-line board and reads its Jumu'ah", () => {
    const parsed = parseTimetable(
      sheetOf([
        // A begins time printed close beside the Fajr iqamah stays a separate cell.
        led("wi", [80, "4:45"], at200("5:00")),
        [],
        led("#2", at200("12:30")),
        led("ka", at200("3:15")),
        led("xx", at200("4:20")),
        led("yy", at200("6:00")),
        led("zz", at200("1:30")),
      ]),
      REFERENCE,
    );
    expect(timeOf(parsed, "fajr", "iqamah")).toBe("05:00");
    expect(timeOf(parsed, "dhuhr", "iqamah")).toBe("12:30");
    // The skipped line is the Sunrise slot: nothing is shifted into it.
    expect(cellOf(parsed, "sunrise", "adhan")).toBeUndefined();
    expect(timeOf(parsed, "asr", "iqamah")).toBe("15:15");
    expect(timeOf(parsed, "maghrib", "iqamah")).toBe("16:20");
    expect(parsed.jumuah).toEqual([expect.objectContaining({ iqamahAt: "13:30" })]);
  });

  it("reads a stack that tracks the calculated Adhan as start times only", () => {
    const calculated = () => ({
      fajr: "05:00",
      dhuhr: "12:30",
      asr: "15:15",
      maghrib: "16:20",
      isha: "18:00",
    });
    const parsed = parseTimetable(
      sheetOf(
        ["5:00", "12:30", "3:15", "4:20", "6:00", "1:30"].map((t, i) => led(`n${i}`, at200(t))),
      ),
      { ...REFERENCE, calculated },
    );
    expect(parsed.beginsOnly).toBe(true);
    expect(parsed.rows[0]?.cells.every((c) => c.kind === "adhan")).toBe(true);
    expect(timeOf(parsed, "isha", "adhan")).toBe("18:00");
    expect(parsed.jumuah).toEqual([expect.objectContaining({ iqamahAt: "13:30" })]);
  });

  it("finds no stack in two short columns of times", () => {
    const parsed = parseTimetable(
      sheetOf(["5:00", "12:30", "3:15", "4:20"].map((t, i) => led("wi", [i % 2 ? 900 : 100, t]))),
      REFERENCE,
    );
    expect(parsed.layout).toBe("none");
    expect(parsed.rows).toEqual([]);
  });
});
