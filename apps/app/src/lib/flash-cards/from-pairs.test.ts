import { describe, expect, it } from "@jest/globals";

import {
  mcqsFromDuroods,
  mcqsFromJahannamNames,
  mcqsFromSahabaDetails,
  mcqsFromSalahPhrases,
  mcqsFromZikr,
} from "./from-learn-extras";
import {
  fitsWhole,
  mcqsFromDatedEvents,
  mcqsFromEventLocations,
  mcqsFromPairs,
  mcqsFromPairsBothWays,
} from "./from-pairs";
import { mcqsFromZakatGuide } from "./from-zakat-i18n";

const pairs = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((cue, index) => ({
  id: cue.toLowerCase(),
  cue,
  answer: `Answer number ${index + 1}`,
}));

function correctOf(card: { options: string[]; correctIndex: number }): string | undefined {
  return card.options[card.correctIndex];
}

describe("mcqsFromPairs", () => {
  it("asks every cue for its own answer among the others", () => {
    const cards = mcqsFromPairs({
      sourceId: "jannah",
      kind: "test",
      pairs,
      prompt: (cue) => `What is ${cue}?`,
      categoryLabelKey: "flashCards.category.jannah",
    });
    expect(cards).toHaveLength(5);
    expect(cards[0]?.id).toBe("jannah:test:alpha");
    expect(cards[0]?.prompt).toBe("What is Alpha?");
    expect(correctOf(cards[0] as never)).toBe("Answer number 1");
    for (const card of cards) {
      expect(card.options).toHaveLength(4);
      expect(new Set(card.options).size).toBe(4);
    }
  });

  it("needs four distinct answers (extra distractors count)", () => {
    const three = pairs.slice(0, 3);
    const input = { sourceId: "jannah", kind: "t", prompt: (c: string) => c } as const;
    expect(mcqsFromPairs({ ...input, pairs: three })).toEqual([]);
    expect(mcqsFromPairs({ ...input, pairs: three, extraDistractors: ["Other"] })).toHaveLength(3);
  });

  it("builds reverse cards only for answers short enough to quote", () => {
    const cards = mcqsFromPairsBothWays({
      sourceId: "jannah",
      kind: "f",
      reverseKind: "r",
      pairs: [...pairs, { id: "long", cue: "Zeta", answer: "word ".repeat(30) }],
      prompt: (cue) => `What is ${cue}?`,
      reversePrompt: (answer) => `Which is “${answer}”?`,
    });
    expect(cards.filter((card) => card.id.startsWith("jannah:f:"))).toHaveLength(6);
    const reverse = cards.filter((card) => card.id.startsWith("jannah:r:"));
    expect(reverse.map((card) => card.id)).not.toContain("jannah:r:long");
    expect(correctOf(reverse[0] as never)).toBe("Alpha");
  });
});

describe("dated and located events", () => {
  const events = [
    { id: "a", title: "Hijra", year: 622, ah: 1, location: "Madinah" },
    { id: "b", title: "Badr", year: 624, ah: 2, location: "Badr" },
    { id: "c", title: "Uhud", year: 625, ah: 3, location: "Mount Uhud" },
    { id: "d", title: "First revelation", year: 610, location: "Cave of Hira" },
    { id: "e", title: "Undated", year: 0 },
  ];

  it("formats CE and AH dates and skips undated events", () => {
    const cards = mcqsFromDatedEvents("seerah", events);
    expect(cards.map((card) => card.id)).toEqual([
      "seerah:event-date:a",
      "seerah:event-date:b",
      "seerah:event-date:c",
      "seerah:event-date:d",
    ]);
    expect(correctOf(cards[0] as never)).toBe("622 CE (1 AH)");
    expect(correctOf(cards[3] as never)).toBe("610 CE");
  });

  it("asks where events took place", () => {
    const cards = mcqsFromEventLocations("seerah", events);
    expect(cards).toHaveLength(4);
    expect(cards[1]?.prompt).toBe("Where did “Badr” take place?");
    expect(correctOf(cards[1] as never)).toBe("Badr");
  });

  it("fitsWhole rejects empty and over-long text", () => {
    expect(fitsWhole("  ")).toBe(false);
    expect(fitsWhole("short")).toBe(true);
    expect(fitsWhole("x".repeat(200))).toBe(false);
  });
});

describe("learn extras", () => {
  it("drops shared honorifics as sahaba epithets", () => {
    const profile = (id: string, epithet?: string) =>
      ({ id, name: `Name ${id}`, epithet, summary: "s", body: "b", categories: [] }) as never;
    const cards = mcqsFromSahabaDetails([
      profile("1", "al-Siddiq"),
      profile("2", "al-Faruq"),
      profile("3", "Sword of Allah"),
      profile("4", "Dhun-Nurayn"),
      profile("5", "May Allah be pleased with him"),
      profile("6", "May Allah be pleased with him"),
    ]);
    expect(cards.map((card) => card.id)).toEqual([
      "sahaba:epithet:1",
      "sahaba:epithet:2",
      "sahaba:epithet:3",
      "sahaba:epithet:4",
    ]);
  });

  it("does not repeat a Jahannam name that is its own transliteration", () => {
    const names = ["Jahannam", "Saqar", "Ladha", "Hutamah"].map((name) => ({
      id: name,
      name,
      transliteration: name,
      meaning: `${name} meaning`,
      quran: { surah: 1, ayahFrom: 1, label: "Qur'an 1:1" },
      context: "c",
      tafsirNote: "t",
    }));
    const cards = mcqsFromJahannamNames(names as never);
    expect(cards[0]?.prompt).toBe("What does the Qur'anic name Jahannam mean?");
  });

  it("asks salah phrases by transliteration, or by title when it is too long", () => {
    const phrase = (id: string, transliteration: string) =>
      ({
        id,
        title: `After ${id}`,
        when: `When ${id}`,
        arabic: "ا",
        transliteration,
        translation: `Meaning ${id}`,
        meaning: "",
      }) as never;
    const cards = mcqsFromSalahPhrases([
      phrase("a", "Allahu Akbar"),
      phrase("b", "Sami Allahu liman hamidah"),
      phrase("c", "Subhana Rabbiyal-A'la"),
      phrase("d", "word ".repeat(30)),
    ]);
    const meaning = cards.filter((card) => card.id.includes("phrase-meaning"));
    expect(meaning).toHaveLength(4);
    expect(meaning[0]?.prompt).toBe("What is the meaning of “Allahu Akbar”?");
    expect(meaning[3]?.prompt).toBe("What is the meaning of the words said after d?");
    // No "when" card can be built from three quotable phrases (needs four answers).
    expect(cards.filter((card) => card.id.includes("phrase-when"))).toEqual([]);
  });

  it("builds adhkar meaning and whole-virtue cards", () => {
    const zikr = ["a", "b", "c", "d"].map((id) => ({
      id,
      categoryId: "anytime",
      title: `Zikr ${id}`,
      arabic: "ا",
      transliteration: `Translit ${id}`,
      translation: `Translation ${id}`,
      virtues: id === "d" ? "word ".repeat(40) : `Virtue ${id}`,
    }));
    const cards = mcqsFromZikr(zikr as never);
    expect(cards.filter((card) => card.id.startsWith("zikr:meaning:"))).toHaveLength(4);
    // Three whole virtues are not enough for 4-option cards.
    expect(cards.filter((card) => card.id.startsWith("zikr:virtue:"))).toEqual([]);
  });

  it("uses only short durood virtue reports, keyed by source", () => {
    const item = (id: string, kind: "salawat" | "virtue") =>
      ({
        id,
        kind,
        title: id,
        arabic: "ا",
        translation: `Report ${id}`,
        reference: `Ref ${id}`,
      }) as never;
    const cards = mcqsFromDuroods([
      item("1", "virtue"),
      item("2", "virtue"),
      item("3", "virtue"),
      item("4", "virtue"),
      item("5", "salawat"),
    ]);
    expect(cards).toHaveLength(4);
    expect(cards[0]?.prompt).toBe("Which report on sending salawat is from Ref 1?");
  });

  it("reads the zakat guide and the eight recipients from the catalog", () => {
    const catalog: Record<string, string> = {};
    for (const key of ["basics", "purpose", "hawl", "nisab"]) {
      catalog[`zakat.guide.${key}.title`] = `Title ${key}`;
      catalog[`zakat.guide.${key}.summary`] = `Summary ${key}`;
    }
    for (let i = 0; i < 8; i++) {
      catalog[`zakat.recipients.${i}.title`] = `Recipient ${i}`;
      catalog[`zakat.recipients.${i}.body`] = `Who recipient ${i} is`;
    }
    const cards = mcqsFromZakatGuide((key) => catalog[key] ?? key);
    expect(cards.filter((card) => card.id.startsWith("zakat:topic-"))).toHaveLength(8);
    expect(cards.filter((card) => card.id.startsWith("zakat:recipient:"))).toHaveLength(8);
    expect(cards.filter((card) => card.id.startsWith("zakat:recipient-name:"))).toHaveLength(8);
    expect(mcqsFromZakatGuide((key) => key)).toEqual([]);
  });
});
