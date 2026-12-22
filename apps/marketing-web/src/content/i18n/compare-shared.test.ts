import { describe, expect, it } from "vitest";
import { MUNIB_CELLS, MUNIB_NF } from "@/content/compare/shared";
import type { CompareCell } from "@/content/types";
import * as ar from "./ar/compare-shared";
import * as ur from "./ur/compare-shared";

const LOCALES = [
  { name: "Arabic", localizeCell: ar.localizeCell, cells: ar.MUNIB_CELLS_AR, nf: ar.MUNIB_NF_AR },
  { name: "Urdu", localizeCell: ur.localizeCell, cells: ur.MUNIB_CELLS_UR, nf: ur.MUNIB_NF_UR },
] as const;

describe.each(LOCALES)("$name comparison cells", ({ name, localizeCell, cells, nf }) => {
  it("translates a text cell", () => {
    const translated = localizeCell({ text: "No ads" });
    expect(translated).toEqual({ text: expect.any(String) });
    expect(translated).not.toEqual({ text: "No ads" });
  });

  it("translates a note and keeps the status", () => {
    const translated = localizeCell({ status: "yes", note: "On demand" });
    expect(translated).toMatchObject({ status: "yes" });
    expect("note" in translated && translated.note).not.toBe("On demand");
  });

  it("returns a status-only cell unchanged", () => {
    const cell: CompareCell = { status: "no" };
    expect(localizeCell(cell)).toBe(cell);
  });

  it("throws on an untranslated note or text, naming the language", () => {
    expect(() => localizeCell({ status: "yes", note: "Brand new cell" })).toThrow(
      `Missing ${name} for comparison cell "Brand new cell"`,
    );
    expect(() => localizeCell({ text: "Brand new text" })).toThrow(`Missing ${name}`);
  });

  it("localizes every Munib cell with the English status", () => {
    for (const [source, localized] of [
      [MUNIB_CELLS, cells],
      [MUNIB_NF, nf],
    ] as const) {
      expect(Object.keys(localized)).toEqual(Object.keys(source));
      for (const [key, english] of Object.entries(source) as [string, CompareCell][]) {
        const cell = (localized as Record<string, CompareCell>)[key];
        if ("status" in english) expect(cell).toMatchObject({ status: english.status });
        else expect(cell).toHaveProperty("text");
      }
    }
  });
});
