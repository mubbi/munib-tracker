import { describe, expect, it } from "vitest";
import { type ContentTranslations, localizeEntries } from "./localized";

type Entry = { slug: string; title: string };

const SOURCE: readonly Entry[] = [
  { slug: "a", title: "Alpha" },
  { slug: "b", title: "Beta" },
];
const bySlug = (e: Entry) => e.slug;

describe("localizeEntries", () => {
  it("returns the English source as-is for the default locale", () => {
    const translations: ContentTranslations<Entry> = { en: [{ slug: "a", title: "Ignored" }] };
    expect(localizeEntries(SOURCE, translations, "en", bySlug)).toBe(SOURCE);
  });

  it("falls back to English when a locale has no translations", () => {
    expect(localizeEntries(SOURCE, {}, "ar", bySlug)).toBe(SOURCE);
    expect(localizeEntries(SOURCE, { ar: [] }, "ar", bySlug)).toBe(SOURCE);
  });

  it("replaces translated entries by key, keeps the rest in English, in source order", () => {
    const translations: ContentTranslations<Entry> = {
      ur: [
        { slug: "b", title: "بیٹا" },
        { slug: "z", title: "Not in source" },
      ],
    };
    expect(localizeEntries(SOURCE, translations, "ur", bySlug)).toEqual([
      { slug: "a", title: "Alpha" },
      { slug: "b", title: "بیٹا" },
    ]);
  });
});
