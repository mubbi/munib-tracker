import { type AssessDetail, type AssessInput, assessAyahDetailed } from "./assess";
import { greedyWords, matchHeardWords } from "./transcript";
import type { AssessedWord, AssessmentMode, ExpectedAyah, NoFitReason } from "./types";
import { flaggedShare, wordVerdict } from "./verdict";

/**
 * Live and end-of-take judgement for one ayah (NF-3.24, D77). Pure.
 *
 * The model is not a streaming one, so — exactly like `@tilawa/core`'s own
 * FastConformer tracker (`RecitationTracker.feed`: it re-transcribes the whole
 * growing utterance every `trackingTriggerSec` of new audio) — the screen re-runs
 * it over the take so far and calls {@link liveProgress} on each result:
 *
 *   greedy transcript → how far through the ayah the reciter is (the cursor)
 *   forced alignment + GOP over the words reached so far → a calibrated state
 *   for every word the reciter has finished (the word they are on is left open)
 *
 * At the end, {@link assessTake} decides what the take was: nothing heard, not
 * this ayah ("none of its words were heard"), stopped part-way (only the words
 * read get states, the rest are "not read yet"), or a full reading. Every state
 * comes from the same calibrated `wordVerdict` the eval measured; the transcript
 * only ever moves the cursor, it never flags a word.
 */

/** A word counts as finished once its last piece is this many frames (240 ms) behind the take's end. */
export const WORD_DONE_FRAMES = 3;
/** Model frames of voiced audio (≈ 320 ms) below which a take had no recitation in it. */
export const MIN_VOICED_FRAMES = 4;
/** Voiced frames after the last matched word that mean the reciter kept reading (≈ 320 ms). */
export const KEPT_READING_FRAMES = 4;
/**
 * Trailing silence that ends a take on its own once every word is read —
 * `@tilawa/core`'s `UTTERANCE_FINAL_SILENCE_SECONDS` (1.2 s), in 80 ms frames.
 */
export const AUTO_FINISH_SILENT_FRAMES = 15;

export type TakeInput = AssessInput & {
  /** Per model frame (80 ms): 1 when the audio was above the silence floor. */
  voiced?: ArrayLike<number>;
};

export type LiveProgress = {
  /** Engine words reached (the cursor is on engine word `reached`). */
  reached: number;
  /** Engine words `[0, done)` are finished and have a state in `words`. */
  done: number;
  words: AssessedWord[];
  /** Words the model heard at all (0 + voiced audio → "can't find this ayah yet"). */
  heardWords: number;
};

export type TakeOutcome =
  | { kind: "no-fit"; reason: NoFitReason }
  | {
      kind: "assessed";
      mode: AssessmentMode;
      /** States of the engine words read (all of them unless `partial`). */
      words: AssessedWord[];
      /** Engine words read: `[0, reached)`. */
      reached: number;
      /** The reciter stopped before the end of the ayah. */
      partial: boolean;
      /** More than `maxFlaggedShare` of the words read are flagged. */
      mostlyUnclear: boolean;
    };

function countVoiced(voiced: ArrayLike<number> | undefined, from = 0): number {
  if (!voiced) return 0;
  let n = 0;
  for (let t = Math.max(0, from); t < voiced.length; t++) if (voiced[t]) n += 1;
  return n;
}

/** Trailing silent frames at the end of the take (for auto-finish). */
export function trailingSilentFrames(voiced: ArrayLike<number> | undefined): number {
  if (!voiced) return 0;
  let n = 0;
  for (let t = voiced.length - 1; t >= 0 && !voiced[t]; t--) n += 1;
  return n;
}

function prefixOf(expected: ExpectedAyah, count: number): ExpectedAyah {
  return { ...expected, words: expected.words.slice(0, count) };
}

/** Calibrated state per aligned word of `detail` (no whole-take gates). */
function statesOf(detail: AssessDetail, input: AssessInput): AssessedWord[] {
  return detail.scores.map((score, i) => {
    // scores, engineWords and windows are one entry per aligned word, in step.
    const word = detail.engineWords[i];
    const window = detail.windows[i];
    if (word === undefined || window === undefined) {
      throw new RangeError("statesOf: scores, engine words and windows are out of step");
    }
    return {
      word,
      state: wordVerdict(score, input.thresholds, input.mode, input.offset),
      startMs: window.startMs,
      endMs: window.endMs,
    };
  });
}

/** Shown words only: the optional basmala of a surah's first ayah never counts. */
function shownStates(words: readonly AssessedWord[], expected: ExpectedAyah) {
  return words.filter((w) => !expected.words[w.word]?.optional).map((w) => w.state);
}

export function liveProgress(input: TakeInput): LiveProgress {
  const heard = greedyWords(input.matrix, input.pieces);
  const match = matchHeardWords(heard, input.expected.words);
  const none: LiveProgress = { reached: 0, done: 0, words: [], heardWords: heard.length };
  if (!match.reached) return none;
  const detail = assessAyahDetailed({
    ...input,
    expected: prefixOf(input.expected, match.reached),
  });
  const last = detail.scores.at(-1);
  if (!detail.alignment || detail.alignment.score < input.thresholds.fitMin || !last) {
    return { ...none, reached: match.reached };
  }
  const lastDone =
    match.heardAfter > 0 || last.endFrame + WORD_DONE_FRAMES < input.matrix.timeSteps;
  const done = lastDone ? match.reached : match.reached - 1;
  return {
    reached: match.reached,
    done,
    words: statesOf(detail, input).filter((w) => w.word < done),
    heardWords: heard.length,
  };
}

/** True once every word is finished and the reciter has been quiet for {@link AUTO_FINISH_SILENT_FRAMES}. */
export function shouldAutoFinish(
  progress: LiveProgress,
  totalWords: number,
  voiced: ArrayLike<number> | undefined,
): boolean {
  return (
    totalWords > 0 &&
    progress.done >= totalWords &&
    trailingSilentFrames(voiced) >= AUTO_FINISH_SILENT_FRAMES
  );
}

export function assessTake(input: TakeInput): TakeOutcome {
  const heard = greedyWords(input.matrix, input.pieces);
  if (!heard.length && countVoiced(input.voiced) < MIN_VOICED_FRAMES) {
    return { kind: "no-fit", reason: "no-speech" };
  }
  const total = input.expected.words.length;
  const match = matchHeardWords(heard, input.expected.words);
  // Did the reciter stop part-way? Only when the words they read are found, nothing
  // of the ayah's rest was heard and the audio after the last found word is quiet.
  const lastHeardIndex = match.reached ? match.heardFor[match.reached - 1] : undefined;
  const lastHeard = lastHeardIndex === undefined ? undefined : heard[lastHeardIndex];
  const keptReading =
    match.heardAfter > 0 ||
    (lastHeard != null &&
      countVoiced(input.voiced, lastHeard.endFrame + WORD_DONE_FRAMES) >= KEPT_READING_FRAMES);
  // Only the optional basmala found: nothing of the ayah itself to stop part-way through.
  const readsAyah = input.expected.words.slice(0, match.reached).some((w) => !w.optional);
  const partial = readsAyah && match.reached < total && !keptReading;
  const reached = partial ? match.reached : total;
  const expected = partial ? prefixOf(input.expected, reached) : input.expected;

  const detail = assessAyahDetailed({ ...input, expected });
  const { assessment } = detail;
  if (assessment.status === "no-fit" && assessment.reason !== "too-many-flags") {
    // The audio doesn't fit this ayah at all: say so — every word is unheard (D77).
    if (assessment.reason === "different-passage") return { kind: "no-fit", reason: "not-heard" };
    return { kind: "no-fit", reason: assessment.reason };
  }
  const words = statesOf(detail, input);
  return {
    kind: "assessed",
    mode: input.mode,
    words,
    reached,
    partial,
    mostlyUnclear:
      flaggedShare(shownStates(words, input.expected)) > input.thresholds.maxFlaggedShare,
  };
}
