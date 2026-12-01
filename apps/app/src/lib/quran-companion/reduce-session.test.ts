import { identityAlignment } from "./align-words";
import {
  ayahOutcome,
  beginTake,
  countWords,
  createAyahState,
  createSessionState,
  reduceSession,
  tryAgainIndexes,
  visibleWordStates,
} from "./reduce-session";
import type { CompanionEvent } from "./types";

const WORDS = ["a", "b", "c", "d"];

function session(alignment = identityAlignment(4)) {
  return beginTake(createSessionState([createAyahState(2, WORDS, alignment)]), 2);
}

const pos = (matched: number[], engineWord = Math.max(0, ...matched)): CompanionEvent => ({
  type: "position",
  surah: 1,
  ayah: 2,
  engineWord,
  totalWords: 4,
  matched,
});

function run(events: CompanionEvent[], start = session()) {
  return events.reduce(reduceSession, start);
}

const verdicts = (
  ...words: [number, "heard" | "unsure" | "wrong" | "skipped"][]
): CompanionEvent => ({
  type: "verdicts",
  surah: 1,
  ayah: 2,
  words: words.map(([engineWord, verdict]) => ({ engineWord, verdict })),
});

describe("reduceSession — engine verdicts", () => {
  it("marks heard, not sure, said differently and not said", () => {
    const s = run([verdicts([0, "heard"], [1, "unsure"], [2, "wrong"], [3, "skipped"])]);
    const a = s.ayahs[2];
    expect(a.states).toEqual(["matched", "uncertain", "confirmedMismatch", "confirmedMismatch"]);
    expect(a.reasons).toEqual([null, null, "wrong", "missing"]);
    expect(a.reached).toBe(true);
  });

  it("replaces what a word showed before", () => {
    const s = run([pos([0, 1, 2]), verdicts([1, "wrong"], [2, "unsure"])]);
    expect(s.ayahs[2].states).toEqual(["matched", "confirmedMismatch", "uncertain", "upcoming"]);
  });

  it("a flagged word heard later is a self-correction", () => {
    const s = run([verdicts([1, "wrong"]), verdicts([1, "heard"])]);
    expect(s.ayahs[2].states[1]).toBe("corrected");
    expect(s.ayahs[2].reasons[1]).toBeNull();
    // …and stays one, whatever the engine says about its sounds afterwards.
    expect(run([verdicts([1, "unsure"])], s).ayahs[2].states[1]).toBe("corrected");
  });

  it("a study word covering several engine words takes the worst verdict", () => {
    const joined = { engineToStudy: [[0], [0], [1]], studyToEngine: [[0, 1], [2]] };
    const start = beginTake(createSessionState([createAyahState(2, ["ab", "c"], joined)]), 2);
    const s = run([verdicts([0, "heard"], [1, "skipped"], [2, "heard"])], start);
    expect(s.ayahs[2].states).toEqual(["confirmedMismatch", "matched"]);
  });

  it("ignores verdicts without an aligned row, for unmapped words or with nothing in them", () => {
    const bare = beginTake(createSessionState([createAyahState(2, WORDS, null)]), 2);
    expect(run([verdicts([0, "wrong"])], bare)).toEqual(bare);
    const start = session();
    expect(run([verdicts([9, "wrong"])], start)).toEqual(start);
    expect(run([verdicts()], start)).toEqual(start);
  });
});

describe("reduceSession", () => {
  it("marks matched words and keeps unheard words upcoming", () => {
    const s = run([pos([0, 1])]);
    expect(s.ayahs[2].states).toEqual(["matched", "matched", "upcoming", "upcoming"]);
    expect(s.ayahs[2].activeIndex).toBe(1);
  });

  it("a gap inside the spoken span is not sure, never red", () => {
    const s = run([pos([0, 2, 3])]);
    expect(s.ayahs[2].states).toEqual(["matched", "uncertain", "matched", "matched"]);
    expect(countWords(s.ayahs[2]).confirmedMismatch).toBe(0);
  });

  it("a confirmed mismatch marks the covered words", () => {
    const s = run([
      pos([0]),
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 2, reason: "missing" },
    ]);
    expect(tryAgainIndexes(s.ayahs[2])).toEqual([1, 2]);
    expect(s.ayahs[2].reasons[1]).toBe("missing");
  });

  it("a self-correction clears the mismatch to corrected", () => {
    const s = run([
      pos([0]),
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 1, reason: "wrong" },
      pos([0, 1, 2, 3]),
    ]);
    expect(s.ayahs[2].states[1]).toBe("corrected");
    expect(tryAgainIndexes(s.ayahs[2])).toEqual([]);
  });

  it("a word already heard when flagged does not count as corrected", () => {
    const s = run([
      pos([0, 1]),
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 1, reason: "vowel" },
      pos([0, 1, 2]),
    ]);
    expect(s.ayahs[2].states[1]).toBe("confirmedMismatch");
  });

  it("a mismatch on an unmapped word stays neutral", () => {
    const alignment = identityAlignment(4);
    alignment.engineToStudy[3] = [];
    alignment.studyToEngine[3] = [];
    const s = run(
      [
        {
          type: "confirmedMismatch",
          surah: 1,
          ayah: 2,
          engineWord: 3,
          words: 1,
          reason: "missing",
        },
      ],
      session(alignment),
    );
    expect(s.ayahs[2].states[3]).toBe("upcoming");
  });

  it("counts not-reached words at the end", () => {
    const s = run([pos([0, 1]), { type: "completed" }]);
    expect(s.status).toBe("settled");
    expect(countWords(s.ayahs[2])).toMatchObject({ matched: 2, notReached: 2 });
  });

  it("listen-only rows (no alignment) stay idle", () => {
    const s = run([pos([0, 1])], session(null as never));
    expect(s.ayahs[2].states.every((st) => st === "idle")).toBe(true);
  });

  it("failed keeps the text and records the code", () => {
    const s = run([{ type: "failed", code: "engine-runtime" }]);
    expect(s.status).toBe("failed");
    expect(s.failure).toBe("engine-runtime");
    expect(s.ayahs[2].words).toEqual(WORDS);
  });
});

describe("ayahOutcome (ladder)", () => {
  it("success when fully reached with no mismatch and few not-sure words", () => {
    expect(ayahOutcome(run([pos([0, 1, 2, 3])]).ayahs[2])).toBe("success");
  });

  it("lapse on a confirmed mismatch", () => {
    const s = run([
      pos([0, 1, 2, 3]),
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 2, words: 1, reason: "wrong" },
    ]);
    expect(ayahOutcome(s.ayahs[2])).toBe("lapse");
  });

  it("uncertain neither advances nor lapses", () => {
    expect(ayahOutcome(run([pos([0, 3])]).ayahs[2])).toBe("neutral");
  });

  it("a partial take is neutral", () => {
    expect(ayahOutcome(run([pos([0, 1])]).ayahs[2])).toBe("neutral");
  });

  it("listen-only is neutral", () => {
    expect(ayahOutcome(createAyahState(2, WORDS, null))).toBe("neutral");
  });
});

describe("visibleWordStates (feedback timing)", () => {
  const flagged = run([
    pos([0]),
    { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 1, reason: "missing" },
  ]).ayahs[2];

  it("ayah timing hides the mismatch while the take is live", () => {
    expect(visibleWordStates(flagged, "ayah", true)[1]).toBe("upcoming");
    expect(visibleWordStates(flagged, "ayah", false)[1]).toBe("confirmedMismatch");
  });

  it("live timing shows it at once", () => {
    expect(visibleWordStates(flagged, "live", true)[1]).toBe("confirmedMismatch");
  });

  it("end timing shows no marks on the session screen", () => {
    expect(visibleWordStates(flagged, "end", false).every((s) => s === "idle")).toBe(true);
  });
});

describe("reduceSession lifecycle events", () => {
  it("starts listening and clears a failure", () => {
    const failed = run([{ type: "failed", code: "engine-runtime" }]);
    expect(run([{ type: "started" }], failed)).toMatchObject({
      status: "listening",
      failure: null,
    });
  });

  it("settles on completed", () => {
    expect(run([{ type: "completed" }]).status).toBe("settled");
  });

  it("counts extra words on the ayah", () => {
    const s = run([{ type: "extra", surah: 1, ayah: 2, engineWord: 1 }]);
    expect(s.ayahs[2].extras).toBe(1);
  });

  it("marks heard and upcoming words uncertain, keeping mismatches", () => {
    const s = run([
      pos([0]),
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 1, reason: "wrong" },
      { type: "uncertain", surah: 1, ayah: 2, engineWord: 0, words: 3 },
    ]);
    expect(s.ayahs[2].states.slice(0, 3)).toEqual(["uncertain", "confirmedMismatch", "uncertain"]);
  });

  it("ignores uncertain events on listen-only rows", () => {
    const listen = beginTake(createSessionState([createAyahState(2, WORDS, null)]), 2);
    const s = run([{ type: "uncertain", surah: 1, ayah: 2, engineWord: 0, words: 0 }], listen);
    expect(s.ayahs[2].states).toEqual(["idle", "idle", "idle", "idle"]);
  });

  it("ignores events for unknown ayahs and unknown types", () => {
    const start = session();
    expect(run([{ type: "extra", surah: 1, ayah: 99, engineWord: 0 }], start).ayahs).toEqual(
      start.ayahs,
    );
    expect(reduceSession(start, { type: "mystery" } as never)).toBe(start);
  });
});

describe("reduceSession edge cases", () => {
  it("creates an empty idle session by default", () => {
    expect(createSessionState()).toEqual({ status: "idle", failure: null, ayahs: {} });
  });

  it("starts listening when a take begins on an ayah that has no row yet", () => {
    const s = beginTake(createSessionState(), 9);
    expect(s).toEqual({ status: "listening", failure: null, ayahs: {} });
  });

  it("keeps a corrected word corrected when it is heard again", () => {
    const s = run([
      { type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 1, words: 1, reason: "wrong" },
      pos([1]),
      pos([1]),
    ]);
    expect(s.ayahs[2].states[1]).toBe("corrected");
  });

  it("a position with no heard words leaves the row as it was, keeping the active word", () => {
    const first = run([pos([0], 0)]);
    const s = reduceSession(first, pos([], 99));
    expect(s.ayahs[2].states).toEqual(["matched", "upcoming", "upcoming", "upcoming"]);
    expect(s.ayahs[2].activeIndex).toBe(0);
    expect(s.ayahs[2].reached).toBe(true);
  });

  it("ignores a confirmed mismatch on a listen-only row", () => {
    const start = session(null as never);
    const s = run(
      [{ type: "confirmedMismatch", surah: 1, ayah: 2, engineWord: 0, words: 1, reason: "wrong" }],
      start,
    );
    expect(s.ayahs[2]).toBe(start.ayahs[2]);
  });

  it("counts corrected words and ignores idle ones", () => {
    const row = { ...createAyahState(2, WORDS, identityAlignment(4)) };
    row.states = ["corrected", "idle", "matched", "upcoming"];
    expect(countWords(row)).toEqual({
      matched: 1,
      uncertain: 0,
      confirmedMismatch: 0,
      corrected: 1,
      notReached: 1,
    });
  });

  it("an ayah with no study words succeeds once reached", () => {
    const row = { ...createAyahState(2, [], identityAlignment(0)), takes: 1, reached: true };
    expect(ayahOutcome(row)).toBe("success");
  });

  it("shows raw states for a listen-only row and a corrected word as matched mid-take", () => {
    const listenOnly = createAyahState(2, WORDS, null);
    expect(visibleWordStates(listenOnly, "end", true)).toBe(listenOnly.states);

    const row = { ...createAyahState(2, WORDS, identityAlignment(4)) };
    row.states = ["corrected", "confirmedMismatch", "uncertain", "upcoming"];
    expect(visibleWordStates(row, "ayah", true)).toEqual([
      "matched",
      "upcoming",
      "uncertain",
      "upcoming",
    ]);
  });
});
