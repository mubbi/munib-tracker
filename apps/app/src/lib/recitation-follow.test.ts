import { fetchAyahWordSegments } from "@/api/quran-words";
import {
  ayahWordRanges,
  ensureRecitationSegments,
  markRecitedWordInRuns,
  parseAyahKey,
  quantizePosition,
  recitationFollowStore,
  segmentsFor,
  segmentsKey,
  splitAtWord,
} from "@/lib/recitation-follow";
import { resetRecitation } from "@/test-support/recitation-follow";

jest.mock("@/api/quran-words", () => ({ fetchAyahWordSegments: jest.fn() }));

const mockFetch = jest.mocked(fetchAyahWordSegments);

// Waqf sign "ۛ" stands alone between words (marks-only token, never a word).
const AYAH = "ذَٰلِكَ ٱلْكِتَـٰبُ لَا رَيْبَ ۛ فِيهِ ۛ هُدًى";
const WORDS = ["ذَٰلِكَ", "ٱلْكِتَـٰبُ", "لَا", "رَيْبَ", "فِيهِ", "هُدًى"];

/** Lets the mocked fetch promise settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("recitation-follow", () => {
  beforeEach(() => {
    resetRecitation();
    mockFetch.mockReset();
  });

  describe("ayahWordRanges / splitAtWord", () => {
    it("indexes words like splitAyahWords, skipping marks-only tokens", () => {
      expect(ayahWordRanges(AYAH).map((r) => AYAH.slice(r.start, r.end))).toEqual(WORDS);
    });

    it("cuts the text around one word, keeping every character", () => {
      const parts = splitAtWord(AYAH, 4);
      expect(parts?.[1]).toBe("فِيهِ");
      expect(parts?.join("")).toBe(AYAH);
    });

    it.each([null, undefined, -1, 6])("returns null for word %p", (index) => {
      expect(splitAtWord(AYAH, index)).toBeNull();
    });
  });

  describe("markRecitedWordInRuns", () => {
    it("cuts the word out of the run it falls in", () => {
      expect(markRecitedWordInRuns(["ذَٰلِكَ ٱلْ", "كِتَـٰبُ لَا"], 2)).toEqual([
        [{ text: "ذَٰلِكَ ٱلْ", recited: false }],
        [
          { text: "كِتَـٰبُ ", recited: false },
          { text: "لَا", recited: true },
        ],
      ]);
    });

    it("marks a word that spans two runs in both", () => {
      expect(markRecitedWordInRuns(["ذَٰلِكَ ٱلْ", "كِتَـٰبُ لَا"], 1)).toEqual([
        [
          { text: "ذَٰلِكَ ", recited: false },
          { text: "ٱلْ", recited: true },
        ],
        [
          { text: "كِتَـٰبُ", recited: true },
          { text: " لَا", recited: false },
        ],
      ]);
    });

    it.each([null, 3])("returns null for word %p", (index) => {
      expect(markRecitedWordInRuns(["ذَٰلِكَ ٱلْكِتَـٰبُ", " لَا"], index)).toBeNull();
    });
  });

  it.each([
    ["2:255", { surah: 2, ayah: 255 }],
    ["guide:2:255:0-end", null],
    ["letter:alif", null],
    [null, null],
  ])("parseAyahKey(%p)", (key, expected) => {
    expect(parseAyahKey(key)).toEqual(expected);
  });

  it.each([
    [1.234, 1.2],
    [0, 0],
    [-1, 0],
    [Number.NaN, 0],
  ])("quantizePosition(%p) → %p", (seconds, expected) => {
    expect(quantizePosition(seconds)).toBeCloseTo(expected);
  });

  describe("ensureRecitationSegments", () => {
    const KEY = segmentsKey(7, 2, 255);

    it("loads a mapped reciter's timings once and stores them", async () => {
      mockFetch.mockResolvedValue([[1, 0, 400]]);
      ensureRecitationSegments("Alafasy_128kbps", 2, 255);
      ensureRecitationSegments("Alafasy_128kbps", 2, 255);
      await settle();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(7, 2, 255);
      expect(recitationFollowStore.getState().segments[KEY]).toEqual([[1, 0, 400]]);
      // Already loaded: never fetched again.
      ensureRecitationSegments("Alafasy_128kbps", 2, 255);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("stores null when the load fails (even-split fallback)", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));
      ensureRecitationSegments("Alafasy_128kbps", 2, 255);
      await settle();
      expect(recitationFollowStore.getState().segments[KEY]).toBeNull();
    });

    it("skips reciters without Quran.com timings", () => {
      ensureRecitationSegments("Unmapped_Test_Reciter", 2, 255);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("segmentsFor reads the playing reciter's entry", () => {
      recitationFollowStore.setState({
        reciterDir: "Alafasy_128kbps",
        segments: { [KEY]: [[1, 0, 400]] },
      });
      const state = recitationFollowStore.getState();
      expect(segmentsFor(state, 2, 255)).toEqual([[1, 0, 400]]);
      expect(segmentsFor(state, 2, 254)).toBeUndefined();
      expect(segmentsFor({ ...state, reciterDir: "Unmapped_Test_Reciter" }, 2, 255)).toBeNull();
    });
  });
});
