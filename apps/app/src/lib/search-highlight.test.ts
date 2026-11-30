import { highlightSegments } from "@/lib/search-highlight";

describe("highlightSegments", () => {
  it("marks every case-insensitive occurrence of each query word", () => {
    expect(highlightSegments("Ar-Rahman, the Most Merciful", "rahman merciful")).toEqual([
      { text: "Ar-", match: false },
      { text: "Rahman", match: true },
      { text: ", the Most ", match: false },
      { text: "Merciful", match: true },
    ]);
  });

  it("ignores one-letter words and an empty query", () => {
    expect(highlightSegments("A dua", "a")).toEqual([{ text: "A dua", match: false }]);
    expect(highlightSegments("A dua", "   ")).toEqual([{ text: "A dua", match: false }]);
  });

  it("treats RegExp characters in the query literally", () => {
    expect(highlightSegments("Surah 2:255 (Ayat al-Kursi)", "(ayat")).toEqual([
      { text: "Surah 2:255 ", match: false },
      { text: "(Ayat", match: true },
      { text: " al-Kursi)", match: false },
    ]);
  });

  it("returns the whole text unmarked when nothing matches", () => {
    expect(highlightSegments("Patience", "sabr")).toEqual([{ text: "Patience", match: false }]);
  });
});
