import {
  READ_CLEAR,
  READ_OTHER,
  READ_SKIPPED,
  TOY_PIECES,
  toyAyah,
  toyLogprobs,
} from "@/test-support/quran-pronunciation";

import { greedyWords, matchHeardWords, wordsMatch } from "./transcript";

const heardOf = (frames: readonly (number | null)[]) =>
  greedyWords(toyLogprobs(frames), TOY_PIECES);

describe("greedyWords (what the model heard)", () => {
  it("spells the greedy path word by word, with frames", () => {
    expect(heardOf(READ_CLEAR)).toEqual([
      { text: "بسم", startFrame: 1, endFrame: 3 },
      { text: "ربك", startFrame: 6, endFrame: 6 },
      { text: "قل", startFrame: 9, endFrame: 9 },
    ]);
  });

  it("collapses a piece held over several frames and drops blanks and fillers", () => {
    expect(heardOf([null, 4, 4, 4, 5, null]).map((w) => w.text)).toEqual(["قل"]);
  });

  it("hears nothing in silence", () => {
    expect(heardOf([null, null, null])).toEqual([]);
  });
});

describe("wordsMatch (@tilawa/core tracker rule)", () => {
  it("needs short words to be equal and longer ones to be close", () => {
    expect(wordsMatch("قل", "قل")).toBe(true);
    expect(wordsMatch("هل", "قل")).toBe(false);
    expect(wordsMatch("ربكم", "ربك")).toBe(true);
    expect(wordsMatch("سمع", "ربك")).toBe(false);
  });
});

describe("matchHeardWords", () => {
  const words = toyAyah().words;

  it("reaches the end of a full reading", () => {
    expect(matchHeardWords(heardOf(READ_CLEAR), words)).toEqual({
      heardFor: [0, 1, 2],
      reached: 3,
      heardAfter: 0,
    });
  });

  it("keeps the words after a skipped one", () => {
    expect(matchHeardWords(heardOf(READ_SKIPPED), words)).toMatchObject({
      heardFor: [0, -1, 1],
      reached: 3,
    });
  });

  it("reaches nothing when another passage is read", () => {
    expect(matchHeardWords(heardOf(READ_OTHER), words)).toEqual({
      heardFor: [-1, -1, -1],
      reached: 0,
      heardAfter: 4,
    });
  });

  it("stops at the last word read", () => {
    const firstTwo = READ_CLEAR.slice(0, 7);
    expect(matchHeardWords(heardOf(firstTwo), words)).toMatchObject({ reached: 2, heardAfter: 0 });
  });
});
