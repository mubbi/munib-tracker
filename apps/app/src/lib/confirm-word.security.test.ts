import { confirmWordMatches, foldConfirmWord } from "./confirm-word";

/**
 * Typed confirmations gate destructive or access-granting actions (account
 * deletion, promoting a family parent who then sees the children's Salah).
 * `loose` must forgive keyboard differences without letting a different word,
 * a prefix, an empty input or a look-alike from another script through.
 */

describe("exact mode (account deletion)", () => {
  it.each([
    ["a lower-case word", "delete"],
    ["a prefix", "DELET"],
    ["a longer word", "DELETED"],
    ["an inner space", "DE LETE"],
    ["a zero-width joiner inside", "DEL‍ETE"],
    ["full-width letters", "ＤＥＬＥＴＥ"],
  ])("rejects %s", (_label, typed) => {
    expect(confirmWordMatches(typed, "DELETE")).toBe(false);
  });

  it("never matches an empty input against a non-empty word", () => {
    expect(confirmWordMatches("", "DELETE")).toBe(false);
    expect(confirmWordMatches("   ", "DELETE")).toBe(false);
  });
});

describe("loose mode (names)", () => {
  it.each([
    ["zero-width characters typed inside", "Bi​la⁠l", "Bilal"],
    ["a byte-order mark", "﻿Bilal", "Bilal"],
    ["tabs and newlines as spaces", "Bilal\t\nAhmed", "Bilal Ahmed"],
    ["alef maqsura vs yeh", "مصطفى", "مصطفي"],
    ["hamza on waw", "مؤمن", "مومن"],
    ["hamza on yeh", "رئيس", "رييس"],
    ["alef wasla", "ٱلرحمن", "الرحمن"],
    ["a leading hamza on yeh", "ئاسۆ", "ياسۆ"],
  ])("accepts %s", (_label, typed, word) => {
    expect(confirmWordMatches(typed, word, "loose")).toBe(true);
  });

  it.each([
    ["a Cyrillic look-alike letter", "Аli", "Ali"],
    ["a Greek look-alike letter", "Αli", "Ali"],
    ["a prefix", "Fatim", "Fatima"],
    ["an extra letter", "Fatimah", "Fatima"],
    ["a different Arabic letter", "حسن", "حسين"],
    ["a dropped space", "BilalAhmed", "Bilal Ahmed"],
  ])("rejects %s", (_label, typed, word) => {
    expect(confirmWordMatches(typed, word, "loose")).toBe(false);
  });

  it("never matches a word that folds to nothing, even with nothing typed", () => {
    const marksOnly = "َِـ‌";
    expect(foldConfirmWord(marksOnly)).toBe("");
    expect(confirmWordMatches("", marksOnly, "loose")).toBe(false);
    expect(confirmWordMatches(marksOnly, marksOnly, "loose")).toBe(false);
  });

  it("does not let marks-only input match a real name", () => {
    expect(confirmWordMatches("َِ", "علي", "loose")).toBe(false);
  });

  it("is symmetric for the folded forms", () => {
    expect(confirmWordMatches("Aïsha", "aisha", "loose")).toBe(true);
    expect(confirmWordMatches("aisha", "Aïsha", "loose")).toBe(true);
  });

  it("is a fixed point: folding twice changes nothing", () => {
    for (const value of ["  Ḿarḯam ", "فاطمہ", "محمد‌رضا", "ｂｉｌａｌ"]) {
      const once = foldConfirmWord(value);
      expect(foldConfirmWord(once)).toBe(once);
    }
  });
});
