import { coachingState, practiceHistory, practiceSummary } from "@/test-support/tajweed-coaching";

import type { StudyWordTajweed } from "./ayah-words";
import {
  type BuildPlanInput,
  buildCoachingPlan,
  type CoachingAyah,
  collectCoachingAyahs,
  countOccurrences,
  PLAN_WORD_CARDS,
} from "./plan";

const NOW = new Date("2026-11-24T10:00:00.000Z");
const AT = "2026-11-21T00:00:00.000Z";

const word = (
  rules: StudyWordTajweed["rules"],
  categories: StudyWordTajweed["categories"] = [],
): StudyWordTajweed => ({ rules, categories });

function input(overrides: Partial<BuildPlanInput> = {}): BuildPlanInput {
  return {
    ayahs: [],
    wordData: new Map(),
    flagged: [],
    state: coachingState(),
    alignmentReliable: true,
    now: NOW,
    ...overrides,
  };
}

describe("collectCoachingAyahs — session order", () => {
  it("sorts sessions newest first, keeps ties in order and skips sessions without weak ayahs", () => {
    const history = practiceHistory([
      practiceSummary({ id: "a", surah: 1, endedAt: "2026-11-10T00:00:00.000Z", weakAyahs: [1] }),
      practiceSummary({ id: "b", surah: 2, endedAt: "2026-11-20T00:00:00.000Z", weakAyahs: [2] }),
      practiceSummary({ id: "c", surah: 3, endedAt: "2026-11-10T00:00:00.000Z", weakAyahs: [3] }),
      practiceSummary({
        id: "d",
        surah: 4,
        endedAt: "2026-11-30T00:00:00.000Z",
        weakAyahs: undefined,
      }),
    ]);
    const out = collectCoachingAyahs({ history, due: [], flagged: [] });
    expect(out.map((a) => `${a.surah}:${a.ayah}`)).toEqual(["2:2", "1:1", "3:3"]);
  });
});

describe("countOccurrences", () => {
  it("skips ayahs without word data and rules with no category", () => {
    const ayahs: CoachingAyah[] = [
      { surah: 1, ayah: 1, source: "weak" },
      { surah: 1, ayah: 2, source: "weak" },
    ];
    const wordData = new Map([["1:1", [word(["slnt", "qalqalah"])]]]);
    expect(Object.fromEntries(countOccurrences(ayahs, wordData))).toEqual({ qalqalah: 1 });
  });
});

describe("buildCoachingPlan — examples and word cards", () => {
  it("draws examples only from ayahs that have word data", () => {
    const plan = buildCoachingPlan(
      input({
        alignmentReliable: false,
        ayahs: [
          { surah: 9, ayah: 9, source: "due" },
          { surah: 1, ayah: 1, source: "weak" },
        ],
        wordData: new Map([["1:1", [word(["qalqalah"], ["qalqalah"])]]]),
      }),
    );
    expect(plan?.items).toEqual([
      { head: "qalqalah", words: [{ surah: 1, ayah: 1, wordIndex: 0 }], occurrences: 1 },
    ]);
    expect(plan?.wordCards).toBeUndefined();
  });

  it("dedupes flagged words, skips ones with no data or no categories, and caps the cards", () => {
    const wordData = new Map([
      [
        "1:1",
        Array.from({ length: PLAN_WORD_CARDS + 2 }, () => word([], ["ghunna"])).concat(word([])),
      ],
    ]);
    const flagged = [
      { surah: 1, ayah: 1, word: 0, at: AT },
      { surah: 1, ayah: 1, word: 0, at: AT },
      { surah: 5, ayah: 5, word: 0, at: AT },
      { surah: 1, ayah: 1, word: PLAN_WORD_CARDS + 2, at: AT },
      ...Array.from({ length: PLAN_WORD_CARDS + 1 }, (_, i) => ({
        surah: 1,
        ayah: 1,
        word: i + 1,
        at: AT,
      })),
    ];
    const plan = buildCoachingPlan(input({ flagged, wordData }));
    expect(plan?.items).toEqual([]);
    expect(plan?.wordCards?.map((c) => c.wordIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(plan?.wordCards?.[0]).toEqual({
      surah: 1,
      ayah: 1,
      wordIndex: 0,
      categories: ["ghunna"],
    });
  });
});
