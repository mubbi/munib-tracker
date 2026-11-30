import { segmentHighlightedText } from "./quran-verse-detector";

const matchedText = (text: string, query: string) =>
  segmentHighlightedText(text, query)
    .filter((segment) => segment.matched)
    .map((segment) => segment.text);

/**
 * Regression: the haystack dropped every space (each character was normalized
 * alone, and normalize() trims a lone separator to ""), while the needle kept
 * them, so a multi-word phrase never matched. Highlighting fell back to tokens
 * of 3+ characters, leaving short words such as "is" or "no" unhighlighted
 * inside the phrase.
 */
describe("segmentHighlightedText phrase matching", () => {
  const AYAH = "Allah! There is no deity save Him, the Alive, the Eternal. Neither slumber";

  it("highlights a multi-word phrase as one contiguous range, short words included", () => {
    expect(matchedText(AYAH, "there is no deity")).toEqual(["There is no deity"]);
  });

  it("matches across punctuation and repeated spaces", () => {
    expect(matchedText(AYAH, "Him the Alive")).toEqual(["Him, the Alive"]);
    expect(matchedText("the  Alive,   the Eternal", "alive the eternal")).toEqual([
      "Alive,   the Eternal",
    ]);
  });

  it("keeps the segments covering the whole text in order", () => {
    const segments = segmentHighlightedText(AYAH, "is no deity");
    expect(segments.map((segment) => segment.text).join("")).toBe(AYAH);
    expect(segments.find((segment) => segment.matched)).toEqual({
      text: "is no deity",
      matched: true,
      start: AYAH.indexOf("is no deity"),
    });
  });

  it("still highlights single words and falls back to tokens when no phrase matches", () => {
    expect(matchedText(AYAH, "eternal")).toEqual(["Eternal"]);
    expect(matchedText(AYAH, "slumber deity")).toEqual(["deity", "slumber"]);
  });
});
