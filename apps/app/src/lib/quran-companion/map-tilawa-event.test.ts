import type { EngineEvent } from "@tilawa/core";

import recorded from "./__fixtures__/tilawa-v1-events.json";
import {
  createFreeMapper,
  createTakeMapper,
  MAX_FREE_CANDIDATES,
  ONE_WORD_ACQUIRING_CONFIDENCE,
  type TakeMapperOptions,
} from "./map-tilawa-event";
import type { CompanionEvent, WordVerdictKind } from "./types";

type FixtureName = Exclude<keyof typeof recorded, "source">;
const events = (name: FixtureName) => recorded[name] as unknown as EngineEvent[];

/** Words per ayah, as `ref-v3` has them (only the ayahs these tests use). */
const REF_WORDS: Record<string, number> = {
  "1:1": 4,
  "1:2": 4,
  "1:3": 2,
  "1:4": 3,
  "1:5": 4,
  "1:6": 3,
  "1:7": 9,
  "2:1": 1,
  "2:255": 50,
  "3:8": 15,
  "24:35": 48,
  "112:1": 4,
};
const wordsIn = (surah: number, ayah: number) => REF_WORDS[`${surah}:${ayah}`] ?? 0;

function take(surah: number, ayah: number, flags = true): TakeMapperOptions {
  return { surah, ayah, totalWords: wordsIn(surah, ayah), confirmedMismatchEnabled: flags };
}

function replay(list: EngineEvent[], options: TakeMapperOptions): CompanionEvent[] {
  const mapper = createTakeMapper(options);
  return list.flatMap((e) => mapper.push(e));
}

/** The last verdict sent per engine word. */
function finalVerdicts(out: CompanionEvent[]): Map<number, WordVerdictKind> {
  const verdicts = new Map<number, WordVerdictKind>();
  for (const e of out) {
    if (e.type === "verdicts") for (const w of e.words) verdicts.set(w.engineWord, w.verdict);
  }
  return verdicts;
}

const position = (
  state: "locked" | "acquiring" | "ambiguous" | "lost",
  word: [number, number, number],
  extra: Record<string, unknown> = {},
): EngineEvent =>
  ({
    type: "position",
    v: 1,
    timeMs: 0,
    referenceVersion: "ref-v3",
    expected: null,
    state,
    observed: [
      {
        word: { surah: word[0], ayah: word[1], word: word[2] },
        span: {
          start: { surah: word[0], ayah: word[1], word: 1 },
          end: { surah: word[0], ayah: word[1], word: word[2] },
        },
        confidence: 1,
        cost: 0,
        per: 0,
      },
    ],
    ...extra,
  }) as unknown as EngineEvent;

const checker = (
  id: string,
  state: "suspected" | "confirmed" | "resolved" | "uncertain",
  errorClass: string,
  word: [number, number, number],
  extra: Record<string, unknown> = {},
): EngineEvent =>
  ({
    type: "checker",
    v: 1,
    id,
    timeMs: 0,
    state,
    errorClass,
    location: { surah: word[0], ayah: word[1], word: word[2] },
    confidence: 0.9,
    ...extra,
  }) as unknown as EngineEvent;

describe("createTakeMapper (recorded @tilawa/core 2.5.1 events)", () => {
  it("correct 1:2: every word heard, the cursor on the last word, nothing flagged", () => {
    const out = replay(events("takeCorrect_1_2"), take(1, 2));
    expect([...finalVerdicts(out)]).toEqual([
      [0, "heard"],
      [1, "heard"],
      [2, "heard"],
      [3, "heard"],
    ]);
    const last = out.filter((e) => e.type === "position").at(-1);
    expect(last).toEqual({
      type: "position",
      surah: 1,
      ayah: 2,
      engineWord: 3,
      totalWords: 4,
      matched: [0, 1, 2, 3],
    });
  });

  it("correct Ayat al-Kursi: all 50 words heard, no flag", () => {
    const verdicts = finalVerdicts(replay(events("takeCorrect_2_255"), take(2, 255)));
    expect(verdicts.size).toBe(50);
    expect([...verdicts.values()].every((v) => v === "heard")).toBe(true);
  });

  it("a cut word is shown as owed once read past (due), then not said when confirmed", () => {
    const out = replay(events("takeWordCut_24_35_w12"), take(24, 35));
    const word11 = out
      .filter((e): e is Extract<CompanionEvent, { type: "verdicts" }> => e.type === "verdicts")
      .flatMap((e) => e.words)
      .filter((w) => w.engineWord === 11)
      .map((w) => w.verdict);
    // The locked span first carried over the cut word; the checker then shows it as
    // owed once `due`, and confirmation keeps it "not said".
    expect(word11.at(-1)).toBe("skipped");
    expect(word11.filter((v) => v === "skipped")).toHaveLength(1);
    const verdicts = finalVerdicts(out);
    expect([...verdicts].filter(([, v]) => v !== "heard")).toEqual([[11, "skipped"]]);
    expect(verdicts.size).toBe(48);
  });

  it("a replaced word ends not said; an uncertain suspicion leaves its word not sure", () => {
    const verdicts = finalVerdicts(replay(events("takeWordReplaced_3_8_w4"), take(3, 8)));
    expect(verdicts.get(3)).toBe("skipped");
    expect(verdicts.get(11)).toBe("unsure");
    expect([...verdicts].filter(([, v]) => v !== "heard")).toEqual([
      [3, "skipped"],
      [11, "unsure"],
    ]);
  });

  it("keeps flags as 'not sure' until the build's D11 proof allows 'try again'", () => {
    const verdicts = finalVerdicts(replay(events("takeWordCut_24_35_w12"), take(24, 35, false)));
    expect(verdicts.get(11)).toBe("unsure");
    expect([...verdicts.values()].filter((v) => v === "skipped" || v === "wrong")).toEqual([]);
  });

  it("a last word never said stays unreached (no verdict), the rest heard", () => {
    const verdicts = finalVerdicts(replay(events("takeLastWordUnsaid_112_1"), take(112, 1)));
    expect([...verdicts]).toEqual([
      [0, "heard"],
      [1, "heard"],
      [2, "heard"],
    ]);
  });
});

describe("createTakeMapper (rules)", () => {
  it("ignores positions and checks outside the take's ayah, and non-locked positions", () => {
    const mapper = createTakeMapper(take(1, 2));
    expect(mapper.push(position("locked", [112, 1, 4]))).toEqual([]);
    expect(mapper.push(position("ambiguous", [1, 2, 2]))).toEqual([]);
    expect(mapper.push(position("acquiring", [1, 2, 1]))).toEqual([]);
    expect(mapper.push(position("lost", [1, 2, 1]))).toEqual([]);
    expect(mapper.push(checker("x", "confirmed", "wrong_word", [1, 3, 1]))).toEqual([]);
    expect(mapper.push({ type: "capabilities" } as unknown as EngineEvent)).toEqual([]);
    expect(mapper.push(undefined as unknown as EngineEvent)).toEqual([]);
  });

  it("a one-word ayah counts a sure acquiring position (it never locks)", () => {
    const mapper = createTakeMapper(take(2, 1));
    const sure = position("acquiring", [2, 1, 1]);
    expect(mapper.push(sure)).toEqual([
      { type: "verdicts", surah: 2, ayah: 1, words: [{ engineWord: 0, verdict: "heard" }] },
      { type: "position", surah: 2, ayah: 1, engineWord: 0, totalWords: 1, matched: [0] },
    ]);
    const unsure = createTakeMapper(take(2, 1));
    const weak = position("acquiring", [2, 1, 1], {
      observed: [
        {
          word: { surah: 2, ayah: 1, word: 1 },
          span: {},
          confidence: ONE_WORD_ACQUIRING_CONFIDENCE - 0.1,
        },
      ],
    });
    expect(unsure.push(weak)).toEqual([]);
  });

  it("a confirmed wrong word is said differently; resolved takes it back to heard", () => {
    const mapper = createTakeMapper(take(1, 2));
    mapper.push(position("locked", [1, 2, 3]));
    expect(mapper.push(checker("w", "suspected", "wrong_word", [1, 2, 2]))).toEqual([]);
    expect(mapper.push(checker("w", "confirmed", "wrong_word", [1, 2, 2]))).toEqual([
      { type: "verdicts", surah: 1, ayah: 2, words: [{ engineWord: 1, verdict: "wrong" }] },
    ]);
    // The cursor's matched list leaves the flagged word out.
    const [pos] = mapper.push(position("locked", [1, 2, 4]));
    expect(pos).toMatchObject({ type: "verdicts" });
    const after = mapper.push(position("locked", [1, 2, 4]));
    expect(after).toEqual([
      { type: "position", surah: 1, ayah: 2, engineWord: 3, totalWords: 4, matched: [0, 2, 3] },
    ]);
    expect(mapper.push(checker("w", "resolved", "wrong_word", [1, 2, 2]))).toEqual([
      { type: "verdicts", surah: 1, ayah: 2, words: [{ engineWord: 1, verdict: "heard" }] },
    ]);
  });

  it("an omission is only shown once due; a later uncertain takes it down to not sure", () => {
    const mapper = createTakeMapper(take(1, 2));
    expect(mapper.push(checker("o", "suspected", "omitted_word", [1, 2, 2]))).toEqual([]);
    expect(
      mapper.push(checker("o", "suspected", "omitted_word", [1, 2, 2], { due: true })),
    ).toEqual([
      { type: "verdicts", surah: 1, ayah: 2, words: [{ engineWord: 1, verdict: "skipped" }] },
    ]);
    expect(mapper.push(checker("o", "uncertain", "omitted_word", [1, 2, 2]))).toEqual([
      { type: "verdicts", surah: 1, ayah: 2, words: [{ engineWord: 1, verdict: "unsure" }] },
    ]);
  });

  it("a skipped passage marks its first word not said; a due wrong word is not shown", () => {
    const mapper = createTakeMapper(take(1, 7));
    expect(mapper.push(checker("w", "suspected", "wrong_word", [1, 7, 1], { due: true }))).toEqual(
      [],
    );
    expect(mapper.push(checker("s", "confirmed", "skipped_passage", [1, 7, 3]))).toEqual([
      { type: "verdicts", surah: 1, ayah: 7, words: [{ engineWord: 2, verdict: "skipped" }] },
    ]);
  });

  it("an added word becomes one extra, on confirmation only", () => {
    const mapper = createTakeMapper(take(1, 2));
    expect(mapper.push(checker("a", "suspected", "added_word", [1, 2, 2]))).toEqual([]);
    expect(mapper.push(checker("a", "confirmed", "added_word", [1, 2, 2]))).toEqual([
      { type: "extra", surah: 1, ayah: 2, engineWord: 1 },
    ]);
    expect(mapper.push(checker("a", "confirmed", "added_word", [1, 2, 2]))).toEqual([]);
  });

  it("ignores pronunciation classes, unknown states and malformed checks", () => {
    const mapper = createTakeMapper(take(1, 2));
    expect(mapper.push(checker("p", "confirmed", "missing_shadda", [1, 2, 2]))).toEqual([]);
    expect(mapper.push(checker("q", "odd" as "confirmed", "wrong_word", [1, 2, 2]))).toEqual([]);
    expect(mapper.push(checker("r", "confirmed", "wrong_word", [1, 2, 0]))).toEqual([]);
    const noId = checker("", "confirmed", "wrong_word", [1, 2, 2]) as unknown as { id?: string };
    delete noId.id;
    expect(mapper.push(noId as unknown as EngineEvent)).toEqual([]);
  });

  it("withdrawn words go back to unheard; a later lock shows them again", () => {
    const mapper = createTakeMapper(take(1, 2));
    mapper.push(position("locked", [1, 2, 2]));
    const withdrawn = position("ambiguous", [1, 1, 1], {
      withdrawn: [
        { surah: 1, ayah: 2, word: 1 },
        { surah: 1, ayah: 2, word: 2 },
        { surah: 9, ayah: 9, word: 1 },
      ],
    });
    expect(mapper.push(withdrawn)).toEqual([
      {
        type: "verdicts",
        surah: 1,
        ayah: 2,
        words: [
          { engineWord: 0, verdict: "unheard" },
          { engineWord: 1, verdict: "unheard" },
        ],
      },
    ]);
    expect(mapper.push(position("locked", [1, 2, 1]))[0]).toEqual({
      type: "verdicts",
      surah: 1,
      ayah: 2,
      words: [{ engineWord: 0, verdict: "heard" }],
    });
  });

  it("a span entering from an earlier ayah covers the take's words from the first", () => {
    const mapper = createTakeMapper(take(1, 2));
    const crossing = position("locked", [1, 2, 2], {
      observed: [
        {
          word: { surah: 1, ayah: 2, word: 2 },
          span: { start: { surah: 1, ayah: 1, word: 3 } },
          confidence: 1,
        },
      ],
    });
    const out = mapper.push(crossing);
    expect(out.at(-1)).toMatchObject({ type: "position", matched: [0, 1] });
  });
});

describe("createFreeMapper (recorded free recitation)", () => {
  function replayFree(name: FixtureName) {
    const mapper = createFreeMapper(wordsIn);
    const list = events(name);
    return { out: list.flatMap((e) => mapper.push(e)), mapper };
  }

  it("Al-Fatiha: guesses first, then follows and confirms each ayah once its last word is reached", () => {
    const { out, mapper } = replayFree("freeFatiha");
    const candidates = out.filter((e) => e.type === "verseCandidates");
    expect(candidates.length).toBeGreaterThan(0);
    for (const c of candidates) {
      if (c.type !== "verseCandidates") continue;
      expect(c.candidates.length).toBeLessThanOrEqual(MAX_FREE_CANDIDATES);
      expect(c).toMatchObject({ stable: false, final: false });
    }
    const confirmed = out
      .filter((e): e is Extract<CompanionEvent, { type: "verseMatch" }> => e.type === "verseMatch")
      .map((e) => `${e.surah}:${e.ayah}`);
    // 1:2 (shared with 10:10 / 39:75 / 40:65) is confirmed when the span that locks 1:3 covers it.
    expect(confirmed).toEqual(["1:2", "1:3", "1:4", "1:5", "1:6", "1:7"]);
    const sequence = mapper.finish([
      { surah: 1, ayah: 2 },
      { surah: 1, ayah: 3 },
      { surah: 9, ayah: 0 },
    ]);
    expect(sequence).toEqual([
      {
        type: "verseSequence",
        verses: [
          { surah: 1, ayah: 2, confidence: expect.any(Number) },
          { surah: 1, ayah: 3, confidence: expect.any(Number) },
        ],
      },
    ]);
    const positions = out.filter((e) => e.type === "position");
    expect(positions.at(-1)).toEqual({
      type: "position",
      surah: 1,
      ayah: 7,
      engineWord: 8,
      totalWords: 9,
      matched: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    });
  });

  it("ignores checker events and lost positions; an empty candidate list says nothing", () => {
    const mapper = createFreeMapper(wordsIn);
    expect(mapper.push(checker("x", "confirmed", "omitted_word", [1, 3, 1]))).toEqual([]);
    expect(mapper.push(position("lost", [1, 1, 1]))).toEqual([]);
    const empty = position("ambiguous", [1, 1, 1], { observed: [] });
    expect(mapper.push(empty)).toEqual([]);
    const broken = position("locked", [1, 1, 1], { observed: [{ word: null }] });
    expect(mapper.push(broken)).toEqual([]);
  });

  it("lists distinct guesses from observed then hypotheses, clamping confidence", () => {
    const mapper = createFreeMapper(wordsIn);
    const hyp = (s: number, a: number, confidence: number) => ({
      word: { surah: s, ayah: a, word: 1 },
      span: {},
      confidence,
    });
    const out = mapper.push({
      type: "position",
      state: "ambiguous",
      observed: [hyp(2, 1, 1.4), hyp(2, 1, 0.3)],
      hypotheses: [
        hyp(3, 1, -1),
        hyp(7, 1, 0.5),
        hyp(19, 1, 0.5),
        hyp(20, 1, 0.5),
        hyp(26, 1, 0.5),
      ],
    } as unknown as EngineEvent);
    expect(out).toEqual([
      {
        type: "verseCandidates",
        candidates: [
          { surah: 2, ayah: 1, confidence: 1 },
          { surah: 3, ayah: 1, confidence: 0 },
          { surah: 7, ayah: 1, confidence: 0.5 },
          { surah: 19, ayah: 1, confidence: 0.5 },
          { surah: 20, ayah: 1, confidence: 0.5 },
        ],
        stable: false,
        final: false,
      },
    ]);
  });

  it("confirms an ayah once; the sequence carries its best confidence", () => {
    const mapper = createFreeMapper(wordsIn);
    const lockAt = (confidence: number) =>
      mapper.push(
        position("locked", [1, 3, 2], {
          observed: [
            {
              word: { surah: 1, ayah: 3, word: 2 },
              span: { start: { surah: 1, ayah: 3, word: 1 } },
              confidence,
            },
          ],
        }),
      );
    expect(lockAt(0.6).filter((e) => e.type === "verseMatch")).toEqual([
      { type: "verseMatch", surah: 1, ayah: 3, confidence: 0.6 },
    ]);
    expect(lockAt(0.9).filter((e) => e.type === "verseMatch")).toEqual([]);
    expect(lockAt(0.5).filter((e) => e.type === "verseMatch")).toEqual([]);
    expect(mapper.finish([{ surah: 1, ayah: 3 }])).toEqual([
      { type: "verseSequence", verses: [{ surah: 1, ayah: 3, confidence: 0.9 }] },
    ]);
  });
});
