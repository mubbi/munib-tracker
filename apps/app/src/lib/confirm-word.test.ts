import { confirmWordMatches, foldConfirmWord } from "./confirm-word";

describe("confirmWordMatches exact (default, unchanged)", () => {
  it("trims the typed text but keeps case", () => {
    expect(confirmWordMatches("  DELETE ", "DELETE")).toBe(true);
    expect(confirmWordMatches("delete", "DELETE")).toBe(false);
  });
});

describe("confirmWordMatches loose (names)", () => {
  it.each([
    ["case and spacing", "  bilal   ahmed ", "Bilal Ahmed"],
    ["Latin accents", "Aisha", "Aïsha"],
    ["typed accents", "Zoë", "zoe"],
    ["Turkish dotted capital", "ilkay", "İlkay"],
    ["Arabic harakat", "عائشة", "عَائِشَة"],
    ["tatweel", "محمد", "مـحـمـد"],
    ["hamza-alef forms", "احمد", "أحمد"],
    ["Urdu yeh vs Arabic yeh", "علی", "علي"],
    ["Urdu/Persian kaf", "کریم", "كريم"],
    ["Urdu heh goal vs taa marbuta", "فاطمہ", "فاطمة"],
    ["Persian ZWNJ", "محمدرضا", "محمد‌رضا"],
    ["compatibility forms (NFKC)", "ali", "ａｌｉ"],
  ])("ignores %s", (_label, typed, word) => {
    expect(confirmWordMatches(typed, word, "loose")).toBe(true);
  });

  it.each([
    ["a different name", "Bilal", "Bilan"],
    ["a partial name", "Bil", "Bilal"],
    ["Urdu do-chashmi heh (its own letter)", "بہائی", "بھائی"],
    ["Devanagari vowel signs (letters there)", "रम", "राम"],
  ])("still rejects %s", (_label, typed, word) => {
    expect(confirmWordMatches(typed, word, "loose")).toBe(false);
  });

  it("never matches an empty or blank word", () => {
    expect(confirmWordMatches("", "", "loose")).toBe(false);
    expect(confirmWordMatches(" ", "  ", "loose")).toBe(false);
  });

  it("folds to a stable lowercase form", () => {
    expect(foldConfirmWord("  Ḿarḯam ")).toBe("mariam");
  });
});
