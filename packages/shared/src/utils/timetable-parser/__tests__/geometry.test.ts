import { describe, expect, it } from "vitest";

import { prepareRows } from "../geometry";
import type { OcrToken } from "../types";

/**
 * Geometry unit cases (steps 2–3) the sheet fixtures don't reach: confidence
 * scales, blank OCR words, a meridiem printed before its time, and two-word
 * labels that only mean something together.
 */

const H = 20;

/** One OCR word on the baseline row (all at y = 100, height 20). */
function word(text: string, x: number, w: number, conf = 0.95): OcrToken {
  return { text, conf, box: { x, y: 100, w, h: H } };
}

const textsOf = (tokens: readonly OcrToken[]) =>
  prepareRows(tokens).rows.map((row) => row.tokens.map((t) => t.text));

describe.concurrent("prepareRows — confidence", () => {
  it("reads 0–100 confidences as percentages, clamps, and defaults non-finite ones to 0.5", () => {
    const { rows } = prepareRows([
      word("5:30", 0, 50, 95),
      word("6:30", 100, 50, Number.NaN),
      word("7:30", 200, 50, -0.2),
      word("8:30", 300, 50, 0.7),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokens.map((t) => [t.text, t.conf])).toEqual([
      ["5:30", 0.95],
      ["6:30", 0.5],
      ["7:30", 0],
      ["8:30", 0.7],
    ]);
  });
});

describe.concurrent("prepareRows — word splitting", () => {
  it("drops blank and zero-size OCR words", () => {
    const blank = word("   ", 0, 40);
    const flat: OcrToken = { text: "Asr", conf: 0.9, box: { x: 60, y: 100, w: 30, h: 0 } };
    expect(textsOf([blank, flat, word("Fajr", 120, 40)])).toEqual([["Fajr"]]);
  });

  it("splits a phrase into words with proportional boxes", () => {
    const { rows } = prepareRows([word("Fajr 5:30", 0, 90)]);
    const [fajr, time] = rows[0]?.tokens ?? [];
    expect(fajr).toMatchObject({ text: "Fajr", w: 40 });
    expect(time).toMatchObject({ text: "5:30", w: 40 });
    expect((time?.cx ?? 0) - (fajr?.cx ?? 0)).toBe(50);
  });
});

describe.concurrent("prepareRows — meridiem markers", () => {
  it("attaches a marker printed just before its time, keeping time-first text", () => {
    expect(textsOf([word("PM", 0, 30), word("5:30", 34, 50)])).toEqual([["5:30 PM"]]);
  });

  it("leaves a marker too far from any time alone", () => {
    expect(textsOf([word("5:30", 0, 50), word("PM", 200, 30)])).toEqual([["5:30", "PM"]]);
  });
});

describe.concurrent("prepareRows — label pairs", () => {
  it("joins two words that only form a label together", () => {
    const { rows } = prepareRows([word("Friday", 0, 70), word("Prayer", 80, 70)]);
    expect(rows[0]?.tokens).toHaveLength(1);
    expect(rows[0]?.tokens[0]).toMatchObject({ text: "FridayPrayer", joined: true, w: 150 });
  });

  it("joins a right-to-left pair in reading order", () => {
    // "صبح صادق" (true dawn) — OCR lists the right-hand word second.
    expect(textsOf([word("صادق", 0, 50), word("صبح", 56, 40)])).toEqual([["صبحصادق"]]);
  });

  it("keeps two labels that each mean something apart", () => {
    expect(textsOf([word("Fajr", 0, 40), word("Begins", 46, 60)])).toEqual([["Fajr", "Begins"]]);
  });
});
