import {
  arabicEstimatePassage,
  englishEstimatePassage,
  POLAR_HADITH_ID,
  POLAR_HADITH_PRINT_NUMBER,
} from "@/lib/polar-hadith";

/**
 * The passage is cut out of the dataset text, so these cases use stand-in text
 * built around the locator words only — the suite holds no hadith text of its
 * own. The real corpus row (`muslim:7373`) is recorded in
 * `docs/proofs/polar-salah-times.md` §1.
 */

// Locator words as the corpus writes them: vowelled, with a right-to-left mark.
const START = "قُلْنَا يَا رَسُولَ اللَّهِ فَذَلِكَ";
const END = "اقْدُرُوا لَهُ قَدْرَهُ";
const RLM = "‏";

describe("the hadith reference", () => {
  it("points at the corpus row and the print number", () => {
    expect(POLAR_HADITH_ID).toBe("muslim:7373");
    expect(POLAR_HADITH_PRINT_NUMBER).toBe("2937");
  });
});

describe("arabicEstimatePassage", () => {
  it("returns the dataset's own stretch from the question to the instruction, marks kept", () => {
    const text = `كلمات قبل ${START} وسط ${RLM}"${RLM} ${END} ${RLM}"${RLM} كلمات بعد`;
    const passage = arabicEstimatePassage(text);
    expect(passage).not.toBeNull();
    expect(passage?.startsWith(START)).toBe(true);
    expect(passage?.endsWith(END)).toBe(true);
    // A slice of the input, not a rewrite of it.
    expect(text.includes(passage ?? "missing")).toBe(true);
    expect(passage).not.toContain("كلمات");
  });

  it("finds the locators whether or not the text carries vowel marks", () => {
    const plain = "قلنا يا رسول الله فذلك شيء اقدروا له قدره";
    expect(arabicEstimatePassage(plain)).toBe(plain);
  });

  it("uses the question nearest to the instruction", () => {
    const text = `${START} أول ثم ${START} ثان ${END}`;
    expect(arabicEstimatePassage(text)).toBe(`${START} ثان ${END}`);
  });

  it("shows nothing rather than a wrong excerpt when a locator is missing or too far away", () => {
    expect(arabicEstimatePassage("نص بلا علامة")).toBeNull();
    expect(arabicEstimatePassage(`نص ${END}`)).toBeNull();
    expect(arabicEstimatePassage(`${START} ${"كلمة ".repeat(80)}${END}`)).toBeNull();
    expect(arabicEstimatePassage("")).toBeNull();
  });
});

describe("englishEstimatePassage", () => {
  it("returns the sentence with the instruction and the question before it, unchanged", () => {
    const text =
      "First sentence here. We asked a question?  He said: No, but you must make an estimate of it. A later sentence.";
    expect(englishEstimatePassage(text)).toBe(
      "We asked a question? He said: No, but you must make an estimate of it.",
    );
  });

  it("returns the single sentence when it is the first one", () => {
    expect(englishEstimatePassage("You must Make an Estimate. Then more.")).toBe(
      "You must Make an Estimate.",
    );
  });

  it("returns null when the dataset wording has no such sentence", () => {
    expect(englishEstimatePassage("Nothing relevant here.")).toBeNull();
    expect(englishEstimatePassage("")).toBeNull();
  });
});
