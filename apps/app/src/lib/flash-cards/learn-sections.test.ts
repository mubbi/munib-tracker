import * as quranGuide from "@/lib/quran-guide";

import { getLearnSectionDef, LEARN_QUIZ_SECTIONS } from "./learn-sections";

function section(id: Parameters<typeof getLearnSectionDef>[0]) {
  const def = getLearnSectionDef(id);
  if (!def) throw new Error(`missing section ${id}`);
  return def;
}

describe("Learn quiz sections", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("every section is ready once its content is ensured", async () => {
    for (const def of LEARN_QUIZ_SECTIONS) {
      await def.ensure();
      expect([def.id, def.isReady()]).toEqual([def.id, true]);
    }
  });

  it("every section collects only its own cards", async () => {
    const counts: Record<string, number> = {};
    for (const def of LEARN_QUIZ_SECTIONS) {
      await def.ensure();
      const cards = def.collect();
      counts[def.id] = cards.length;
      for (const card of cards) expect([def.id, card.sourceId]).toEqual([def.id, def.id]);
    }
    // Most hubs generate cards directly; a few are filled from i18n by build-bank.
    const empty = Object.entries(counts).filter(([, n]) => n === 0);
    expect(empty.length).toBeLessThan(LEARN_QUIZ_SECTIONS.length / 2);
  });

  it("leads with authored questions when there are at least four", async () => {
    const learnQuran = section("learnQuran");
    await learnQuran.ensure();
    const cards = learnQuran.collect();
    expect(cards[0]?.id).toMatch(/^learnQuran:authored:/);
  });

  it("uses only generated cards when too few authored questions exist", async () => {
    const learnQuran = section("learnQuran");
    await learnQuran.ensure();
    const all = learnQuran.collect();
    const authored = all.filter((card) => card.id.includes(":authored:"));
    const realQuiz = quranGuide.getQuranGuideQuiz();
    jest.spyOn(quranGuide, "getQuranGuideQuiz").mockReturnValue(realQuiz.slice(0, 1));

    const cards = learnQuran.collect();
    expect(authored.length).toBeGreaterThanOrEqual(4);
    expect(cards.some((card) => card.id.includes(":authored:"))).toBe(false);
    expect(cards).toHaveLength(all.length - authored.length);
  });

  it("falls back to the Arabic term when a vocabulary entry has no transliteration", async () => {
    const learnQuran = section("learnQuran");
    await learnQuran.ensure();
    const vocabulary = quranGuide.getQuranGuideVocabulary().map((entry) => ({
      ...entry,
      transliteration: "",
    }));
    jest.spyOn(quranGuide, "getQuranGuideVocabulary").mockReturnValue(vocabulary);
    const first = vocabulary[0];
    if (!first) throw new Error("no vocabulary");

    const cards = learnQuran.collect();
    expect(cards.some((card) => card.prompt.includes(first.arabic))).toBe(true);
  });
});
