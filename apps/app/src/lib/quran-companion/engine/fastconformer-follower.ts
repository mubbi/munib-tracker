import {
  buildPieceIndex,
  corpusIndex,
  engineWordTexts,
  expectedAyah,
  type PieceIndex,
  type QuranCorpusRow,
  type VocabJson,
  withoutOptional,
} from "@/lib/quran-pronunciation/ayah-tokens";
import { PINNED_CALIBRATION } from "@/lib/quran-pronunciation/calibration";
import { assessTake, liveProgress } from "@/lib/quran-pronunciation/live";
import type {
  AssessedWord,
  AssessmentMode,
  ExpectedAyah,
  PronunciationThresholds,
  PronunciationWordState,
} from "@/lib/quran-pronunciation/types";
import { voicedFrames } from "@/lib/quran-pronunciation/voiced";
import type { FastConformerRunner } from "@/lib/speech/fastconformer-runner";

import { TARGET_SAMPLE_RATE } from "../audio/resample";
import type { LoadedModelAssets } from "../model/types";
import type { WordVerdictKind } from "../types";

/**
 * FastConformer word follower for a practice take on a KNOWN ayah.
 *
 * `@tilawa/core`'s FastConformer tracker answers "which ayah is this?": it first
 * has to find the ayah in the whole Qur'an and only then reports words, so on a
 * one-ayah take the first word arrived seconds late or not at all. Practice
 * already knows the ayah, so this follower skips the lookup and judges the take
 * exactly like the pronunciation check (`lib/quran-pronunciation/live.ts`, the
 * pipeline the calibration was measured on):
 *
 * - during the take, `liveProgress`: the greedy transcript only moves the cursor;
 *   every finished word gets a state from the forced alignment of the ayah's own
 *   text against the audio;
 * - when it ends, `assessTake`: the same alignment over the whole take, which
 *   also tells a reading that stopped part-way from a full one.
 *
 * A word is "heard" unless the alignment says it looks skipped or very unclear
 * (the calibration's `listen-again`, shown as "missed"). Matching the transcript
 * word by word instead looked fine on correct recitation but hid mistakes: the
 * model re-reads the growing take, its transcript flickers between runs, and
 * marks that only ever accumulate ended up on skipped words too.
 *
 * - The model is offline (not streaming), so every update re-reads audio. Runs
 *   never overlap; one starts when {@link RUN_EVERY_MS} of new audio has arrived
 *   and the previous run is done, so a slow phone updates less often instead of
 *   queueing work or dropping audio.
 * - Cost stays bounded on long ayahs. Once more than {@link COMMIT_AFTER_MS} of
 *   audio is held, the words that ended at least {@link KEEP_TAIL_MS} ago are
 *   committed: their verdicts are final, and the audio before the last of them
 *   is dropped. The cut is always at a word boundary the alignment itself found,
 *   so the next run aligns "the rest of the ayah" against exactly the audio that
 *   holds it. (Cutting at a fixed age instead split words, and the alignment then
 *   forced the remaining text onto audio that no longer contained it — measured:
 *   22 correct words of a 60 s ayah flagged.) {@link WINDOW_MS} is only the hard
 *   cap for audio in which no word could be judged at all.
 * - Engine words are the ayah WITHOUT the basmala the model's corpus prepends to
 *   a surah's first ayah (the row on screen never shows it).
 * - Audio lives in memory for the take only and is dropped on stop / reset.
 */

/** New audio between two runs (the pronunciation check's `LIVE_TRIGGER_MS`). */
export const RUN_EVERY_MS = 500;
/**
 * Audio held before settled words are committed and their audio dropped. Up to
 * here a take is judged whole, exactly as the pronunciation check judges it (its
 * own take cap is 40 s) — on the test ayahs that was free of false flags, while
 * committing earlier (10 s) left one on most ayahs longer than 20 s.
 */
export const COMMIT_AFTER_MS = 40_000;
/** Words that ended within this much of the newest audio are never committed yet. */
export const KEEP_TAIL_MS = 6_000;
/**
 * Audio kept before the cut. A word's end is a point inside the gap to the next
 * word, so the next word may already have begun there; a short lead-in keeps its
 * first sound.
 */
export const CUT_LEAD_IN_MS = 240;
/** Hard cap on the audio one run reads (only reached when no word can be judged). */
export const WINDOW_MS = 60_000;

const RUN_EVERY_SAMPLES = (RUN_EVERY_MS / 1000) * TARGET_SAMPLE_RATE;
const WINDOW_SAMPLES = (WINDOW_MS / 1000) * TARGET_SAMPLE_RATE;
const COMMIT_AFTER_SAMPLES = (COMMIT_AFTER_MS / 1000) * TARGET_SAMPLE_RATE;
const KEEP_TAIL_SAMPLES = (KEEP_TAIL_MS / 1000) * TARGET_SAMPLE_RATE;
const CUT_LEAD_IN_SAMPLES = (CUT_LEAD_IN_MS / 1000) * TARGET_SAMPLE_RATE;
const SAMPLES_PER_MS = TARGET_SAMPLE_RATE / 1000;

const KIND: Record<PronunciationWordState, WordVerdictKind> = {
  clear: "heard",
  // Present, with evidence between the thresholds: heard — never a guessed flag.
  "not-sure": "heard",
  // Looks skipped or very unclear.
  "listen-again": "skipped",
};

export type FollowerUpdate = {
  surah: number;
  ayah: number;
  /** The word the reciter is on. */
  cursor: number;
  totalWords: number;
  /** Words whose judgement changed since the last update. */
  verdicts: { engineWord: number; verdict: WordVerdictKind }[];
};

export type FastConformerFollower = {
  /** Begin a take on `surah:ayah`. False when the pinned corpus has no such ayah. */
  start(surah: number, ayah: number): boolean;
  /** Queue 16 kHz mono PCM. Never blocks; progress arrives through `onUpdate`. */
  feed(samples: Float32Array): void;
  /** End of the take: wait for the run in flight, then judge the whole take. */
  stop(): Promise<void>;
  reset(): void;
  /** Engine words of an ayah (for study-word alignment). */
  words(surah: number, ayah: number): string[];
};

/** The ayah as shown: its engine words minus the optional basmala. */
function shownAyah(
  surah: number,
  ayah: number,
  corpus: ReadonlyMap<string, string>,
): ExpectedAyah | null {
  const row = expectedAyah(surah, ayah, corpus);
  return row ? withoutOptional(row).ayah : null;
}

export function createFastConformerFollower(input: {
  runner: Pick<FastConformerRunner, "run">;
  assets: LoadedModelAssets;
  onUpdate: (update: FollowerUpdate) => void;
  onError: (error: unknown) => void;
  /** The pinned calibration unless a test supplies its own. */
  calibration?: { thresholds: PronunciationThresholds; mode: AssessmentMode };
}): FastConformerFollower {
  const { runner, assets, onUpdate, onError } = input;
  const vocab = assets.json["vocab.json"] as VocabJson;
  const meta = assets.json["export_metadata.json"] as { blank_id?: number } | undefined;
  const quran = assets.json["quran.json"] as QuranCorpusRow[] | undefined;
  const pieces: PieceIndex = buildPieceIndex(vocab, meta?.blank_id ?? 1024);
  const corpus = corpusIndex(Array.isArray(quran) ? quran : []);
  const { thresholds, mode } = input.calibration ?? PINNED_CALIBRATION;

  let expected: ExpectedAyah | null = null;
  /** Bumped per take so a late run never reports into the next one. */
  let take = 0;
  /** The take's audio from the last committed word on (≤ WINDOW_SAMPLES). */
  let chunks: Float32Array[] = [];
  let buffered = 0;
  /** Samples of this take seen so far / covered by the last started run. */
  let total = 0;
  let ranAt = 0;
  let running: Promise<void> | null = null;
  /** The end-of-take run is in progress: no live run may start beside it. */
  let stopping = false;
  /** Judged word → its verdict and the take sample it ended at. */
  let judged = new Map<number, { verdict: WordVerdictKind; endedAt: number }>();
  /** What the screen was last told about each word. */
  let sent = new Map<number, WordVerdictKind>();
  let cursor = 0;
  /** First word not committed yet: runs judge the ayah from here. */
  let baseWord = 0;
  /** What the run before the current one made of each word (see `commit` and `runOnce`). */
  let previous = new Map<number, WordVerdictKind>();

  /** Drop the first `count` held samples. */
  const dropHead = (count: number): void => {
    let left = Math.min(count, buffered);
    while (left > 0) {
      const head = chunks[0];
      if (head === undefined) break;
      if (head.length <= left) {
        chunks.shift();
        buffered -= head.length;
        left -= head.length;
      } else {
        chunks[0] = head.subarray(left);
        buffered -= left;
        left = 0;
      }
    }
  };

  /** The held audio as one buffer (later chunks append to it; earlier ones are freed). */
  const heldAudio = (): Float32Array => {
    const [only] = chunks;
    if (chunks.length === 1 && only) return only;
    const out = new Float32Array(buffered);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    chunks = [out];
    return out;
  };

  /**
   * Commit the leading words that ended long enough ago AND got the same verdict
   * from the run before this one, then drop the audio before them. One run can
   * misjudge a stretch (its cursor guess was off, so the text was aligned onto
   * too little audio); a verdict two runs agree on is safe to freeze.
   */
  const commit = (): void => {
    if (buffered <= COMMIT_AFTER_SAMPLES) return;
    let word = -1;
    let cut = 0;
    for (let index = baseWord; ; index++) {
      const now = judged.get(index);
      if (!now || now.endedAt > total - KEEP_TAIL_SAMPLES) break;
      if (previous.get(index) !== now.verdict) break;
      word = index;
      cut = now.endedAt;
    }
    if (word < 0) return;
    baseWord = word + 1;
    dropHead(cut - CUT_LEAD_IN_SAMPLES - (total - buffered));
  };

  const report = (ayah: ExpectedAyah): void => {
    const verdicts: FollowerUpdate["verdicts"] = [];
    for (const [word, { verdict }] of judged) {
      if (sent.get(word) !== verdict) verdicts.push({ engineWord: word, verdict });
    }
    // A word judged before and not any more was not reached after all.
    for (const word of sent.keys()) {
      if (!judged.has(word)) verdicts.push({ engineWord: word, verdict: "unheard" });
    }
    sent = new Map([...judged].map(([word, { verdict }]) => [word, verdict]));
    const totalWords = ayah.words.length;
    onUpdate({
      surah: ayah.surah,
      ayah: ayah.ayah,
      cursor: Math.min(cursor, Math.max(0, totalWords - 1)),
      totalWords,
      verdicts: verdicts.sort((a, b) => a.engineWord - b.engineWord),
    });
  };

  const runOnce = async (final: boolean): Promise<void> => {
    const ayah = expected;
    if (!ayah || !buffered) return;
    const id = take;
    ranAt = total;
    // Judge the ayah from the first uncommitted word, over the audio held since it.
    const from = baseWord;
    // Every word is committed: nothing is left to judge in whatever follows.
    if (from >= ayah.words.length) return;
    const windowStart = total - buffered;
    // A copy: the runner must not see a buffer that later chunks are appended to.
    const audio = heldAudio().slice();
    const matrix = await runner.run(audio);
    if (id !== take) return;
    const judge = {
      matrix,
      voiced: voicedFrames(audio),
      expected: { ...ayah, words: ayah.words.slice(from) },
      pieces,
      thresholds,
      mode,
      offset: 0,
    };
    let words: readonly AssessedWord[];
    let reached: number;
    if (final) {
      const outcome = assessTake(judge);
      if (outcome.kind === "no-fit") {
        // The whole take does not fit the ayah (or held no recitation). Keep what
        // the runs so far settled: the reciter is told about the words that were
        // heard, and the rest stay not reached.
        report(ayah);
        return;
      }
      words = outcome.words;
      reached = outcome.reached;
    } else {
      const progress = liveProgress(judge);
      // Nothing judged this time (no word finished, or the alignment did not fit):
      // keep what the last run settled rather than blanking the row.
      if (!progress.words.length) {
        cursor = Math.max(cursor, from + progress.reached);
        report(ayah);
        return;
      }
      words = progress.words;
      reached = progress.reached;
    }
    // This run re-read everything from `from` on, so its answer replaces the last one there.
    for (const word of [...judged.keys()]) if (word >= from) judged.delete(word);
    const thisRun = new Map<number, WordVerdictKind>();
    for (const word of words) {
      if (final && word.word >= reached) continue;
      const index = from + word.word;
      const verdict = KIND[word.state];
      thisRun.set(index, verdict);
      // During the take a flag is shown only once two runs in a row agree on it: a
      // single run can misjudge the words near its cursor, and the flag would flash
      // on a word that the next run hears. The end-of-take run needs no second opinion.
      if (!final && verdict === "skipped" && previous.get(index) !== "skipped") continue;
      judged.set(index, { verdict, endedAt: windowStart + word.endMs * SAMPLES_PER_MS });
    }
    cursor = from + reached;
    if (!final) commit();
    previous = thisRun;
    report(ayah);
  };

  const kick = (): void => {
    if (running || stopping || !expected || total - ranAt < RUN_EVERY_SAMPLES) return;
    const id = take;
    running = runOnce(false)
      .catch((error: unknown) => {
        if (id === take) onError(error);
      })
      .finally(() => {
        running = null;
        // Audio that arrived during the run is read by the next one straight away.
        if (id === take) kick();
      });
  };

  const clear = (): void => {
    take += 1;
    chunks = [];
    buffered = 0;
    total = 0;
    ranAt = 0;
    judged = new Map();
    sent = new Map();
    cursor = 0;
    baseWord = 0;
    previous = new Map();
  };

  return {
    start(surah, ayah) {
      clear();
      expected = shownAyah(surah, ayah, corpus);
      return expected != null;
    },

    feed(samples) {
      if (!expected || stopping || !samples.length) return;
      chunks.push(samples.slice());
      buffered += samples.length;
      total += samples.length;
      // Only when nothing could be judged for this long: lose the oldest audio.
      if (buffered > WINDOW_SAMPLES) dropHead(buffered - WINDOW_SAMPLES);
      kick();
    },

    async stop() {
      const id = take;
      // `kick` may chain another run while we wait.
      while (running) await running;
      if (id !== take) return;
      // No more audio is coming: judge the take as a whole.
      stopping = true;
      try {
        if (total > 0) await runOnce(true);
      } finally {
        stopping = false;
        if (id === take) {
          expected = null;
          chunks = [];
          buffered = 0;
        }
      }
    },

    reset() {
      clear();
      expected = null;
    },

    words(surah, ayah) {
      const row = shownAyah(surah, ayah, corpus);
      return row ? engineWordTexts(row) : [];
    },
  };
}
