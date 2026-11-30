import type { OcrResult } from "@munib-tracker/shared/timetable-parser";

import { containedFrame, draftFromMarks, rectFromDrag, timeFromTokens } from "./regions";

describe("timetable regions edge cases", () => {
  it.each([
    ["an empty view width", { width: 0, height: 300 }, { width: 100, height: 100 }],
    ["an empty view height", { width: 300, height: 0 }, { width: 100, height: 100 }],
    ["an unknown image width", { width: 300, height: 300 }, { width: 0, height: 100 }],
    ["an unknown image height", { width: 300, height: 300 }, { width: 100, height: -1 }],
  ])("falls back to the whole view for %s", (_label, view, image) => {
    expect(containedFrame(view, image)).toEqual({
      x: 0,
      y: 0,
      width: view.width,
      height: view.height,
    });
  });

  it.each([
    ["no width", { x: 0, y: 0, width: 0, height: 100 }],
    ["no height", { x: 0, y: 0, width: 100, height: 0 }],
  ])("reads no area from a frame with %s", (_label, frame) => {
    expect(rectFromDrag({ x: 0, y: 0 }, { x: 50, y: 50 }, frame)).toBeNull();
  });

  it("returns null when the tokens inside the area hold no time", () => {
    const ocr: OcrResult = {
      width: 100,
      height: 100,
      tokens: [{ text: "Fajr", conf: 0.9, box: { x: 40, y: 40, w: 10, h: 10 } }],
    } as OcrResult;
    expect(timeFromTokens(ocr, { x: 0.3, y: 0.3, w: 0.4, h: 0.4 })).toBeNull();
  });

  it("leaves unmarked Salah empty and omits Jumu'ah when it was not marked", () => {
    const draft = draftFromMarks({ fajr: " 5:10 " });
    const cells = draft.rows[0]?.cells;
    expect(cells?.fajr).toMatchObject({ text: "5:10", raw: " 5:10 ", edited: true });
    expect(cells?.isha).toMatchObject({ text: "", raw: "", needsReview: false });
    expect(draft.jumuah).toEqual([]);
  });

  it("omits a Jumu'ah mark that is only whitespace", () => {
    expect(draftFromMarks({ jumuah: "   " }).jumuah).toEqual([]);
  });
});
