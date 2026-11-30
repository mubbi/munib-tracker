import {
  READ_CLEAR,
  READ_OTHER,
  READ_SKIPPED,
  TOY_PIECES,
  TOY_THRESHOLDS,
  toyAyah,
  toyLogprobs,
} from "@/test-support/quran-pronunciation";

import {
  AUTO_FINISH_SILENT_FRAMES,
  assessTake,
  liveProgress,
  shouldAutoFinish,
  trailingSilentFrames,
} from "./live";

const voicedOf = (frames: readonly (number | null)[]) =>
  Uint8Array.from(frames, (f) => (f == null ? 0 : 1));

const input = (frames: readonly (number | null)[], mode: "full" | "skipped-only" = "full") => ({
  matrix: toyLogprobs(frames),
  voiced: voicedOf(frames),
  expected: toyAyah(),
  pieces: TOY_PIECES,
  thresholds: TOY_THRESHOLDS,
  mode,
});

const silence = (n: number) => Array.from({ length: n }, () => null);
/** "بسم ربك" read, then a pause: the reciter stopped before the last word. */
const FIRST_TWO_THEN_PAUSE = [...READ_CLEAR.slice(0, 7), ...silence(4)];

describe("liveProgress (D77)", () => {
  it("states every finished word while the reciter is still going", () => {
    const progress = liveProgress(input(FIRST_TWO_THEN_PAUSE));
    expect(progress).toMatchObject({ reached: 2, done: 2 });
    expect(progress.words.map((w) => [w.word, w.state])).toEqual([
      [0, "clear"],
      [1, "clear"],
    ]);
  });

  it("leaves the word being read open", () => {
    const progress = liveProgress(input(READ_CLEAR.slice(0, 7)));
    expect(progress).toMatchObject({ reached: 2, done: 1 });
    expect(progress.words.map((w) => w.word)).toEqual([0]);
  });

  it("reaches nothing while another passage is read", () => {
    expect(liveProgress(input(READ_OTHER))).toMatchObject({ reached: 0, done: 0, heardWords: 4 });
  });
});

describe("shouldAutoFinish", () => {
  it("ends the take after a pause once every word is read", () => {
    const frames = [...READ_CLEAR, ...silence(AUTO_FINISH_SILENT_FRAMES)];
    const voiced = voicedOf(frames);
    const progress = liveProgress(input(frames));
    expect(progress.done).toBe(3);
    expect(trailingSilentFrames(voiced)).toBeGreaterThanOrEqual(AUTO_FINISH_SILENT_FRAMES);
    expect(shouldAutoFinish(progress, 3, voiced)).toBe(true);
  });

  it("keeps listening during a short pause or before the end", () => {
    const short = [...READ_CLEAR, ...silence(3)];
    expect(shouldAutoFinish(liveProgress(input(short)), 3, voicedOf(short))).toBe(false);
    const early = [...FIRST_TWO_THEN_PAUSE, ...silence(AUTO_FINISH_SILENT_FRAMES)];
    expect(shouldAutoFinish(liveProgress(input(early)), 3, voicedOf(early))).toBe(false);
  });
});

describe("assessTake (D77)", () => {
  it("judges a full reading word by word", () => {
    expect(assessTake(input(READ_CLEAR))).toMatchObject({
      kind: "assessed",
      partial: false,
      reached: 3,
      mostlyUnclear: false,
      words: [{ state: "clear" }, { state: "clear" }, { state: "clear" }],
    });
  });

  it("flags a word skipped in the middle", () => {
    const outcome = assessTake(input(READ_SKIPPED));
    expect(outcome.kind === "assessed" && outcome.words[1].state).toBe("listen-again");
  });

  it("only judges the words read when the reciter stopped part-way", () => {
    const outcome = assessTake(input(FIRST_TWO_THEN_PAUSE));
    expect(outcome).toMatchObject({ kind: "assessed", partial: true, reached: 2 });
    expect(outcome.kind === "assessed" && outcome.words.map((w) => w.word)).toEqual([0, 1]);
  });

  it("says none of the ayah's words were heard for another passage", () => {
    expect(assessTake(input(READ_OTHER))).toEqual({ kind: "no-fit", reason: "not-heard" });
  });

  it("says nothing was heard for a silent take", () => {
    expect(assessTake(input(silence(20)))).toEqual({ kind: "no-fit", reason: "no-speech" });
  });
});
