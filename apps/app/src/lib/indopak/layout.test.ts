import {
  ayahsOnPage,
  expandRange,
  indoPakAyahText,
  indoPakPageList,
  lineText,
  lineWords,
  pageForAyah,
  pageStartAyah,
} from "@/lib/indopak/layout";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";

const { text, layout } = buildIndoPakPack();
const pageTwoLine = (index: number) => layout.pages[1]?.[index] ?? { t: "b" as const };

describe("Indo-Pak layout helpers", () => {
  it("expands a line's ayah range, across a surah end too", () => {
    expect(expandRange("2:1-2:3")).toEqual([
      { surah: 2, ayah: 1 },
      { surah: 2, ayah: 2 },
      { surah: 2, ayah: 3 },
    ]);
    expect(expandRange("1:7-2:1")).toEqual([
      { surah: 1, ayah: 7 },
      { surah: 2, ayah: 1 },
    ]);
    expect(expandRange("nonsense")).toEqual([]);
  });

  it("prints a line's words with the ayah-number markers, as the mushaf does", () => {
    expect(lineText(text, pageTwoLine(2))).toBe("w2_1a w2_1b 1 w2_2a w2_2b 2");
    expect(lineWords(text, pageTwoLine(3))).toEqual(["w2_3a", "w2_3b", "3"]);
    expect(lineText(text, pageTwoLine(1))).toBe("");
  });

  it("gives an ayah's text without its number marker", () => {
    expect(indoPakAyahText(text, 2, 4)).toBe("w2_4a w2_4b");
    expect(indoPakAyahText(text, 3, 1)).toBeUndefined();
  });

  it("finds the page holding an ayah, and the ayah a page opens on", () => {
    expect(pageForAyah(layout, 1, 7)).toBe(1);
    expect(pageForAyah(layout, 2, 5)).toBe(2);
    expect(pageStartAyah(layout, 2)).toEqual({ surah: 2, ayah: 1 });
    expect(pageStartAyah(layout, 9)).toBeNull();
  });

  it("lists each ayah on a page once, in reading order", () => {
    expect(ayahsOnPage(layout, 2).map((ref) => `${ref.surah}:${ref.ayah}`)).toEqual([
      "2:1",
      "2:2",
      "2:3",
      "2:4",
      "2:5",
    ]);
  });

  it("builds the page picker rows from the print's own pages", () => {
    const [first, second] = indoPakPageList(layout);
    expect(first).toMatchObject({ page: 1, surah: 1, ayah: 1, juz: 1 });
    expect(second).toMatchObject({
      page: 2,
      surah: 2,
      ayah: 1,
      surahNameTransliteration: expect.any(String),
    });
  });
});
