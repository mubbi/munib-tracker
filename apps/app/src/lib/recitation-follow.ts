import { fetchAyahWordSegments, type WordTimingSegment } from "@/api/quran-words";
import { quranComRecitationId } from "@/constants/tajweed";
import { foldArabicWord } from "@/lib/quran-companion/align-words";
import { createStore } from "@/stores/create-store";

/**
 * Recitation follow-along: which ayah the shared player is reciting and how far
 * into it, so any screen showing that ayah's Arabic can highlight it — and the
 * word being recited — without threading playback props through its tree.
 *
 * One driver (`RecitationFollowDriver`, inside the audio provider) writes the
 * playing ayah and a quantised clock here. Readers select only their own ayah
 * (`hooks/use-recitation-follow.ts`), so a long list re-renders just the row
 * being recited, once per word.
 */
export type RecitationFollowState = {
  /** `surah:ayah` of the Qur'an ayah track in the player (playing or paused), else null. */
  ayahKey: string | null;
  /** everyayah reciter directory of that track (picks the word timings). */
  reciterDir: string | null;
  /** The recitation itself is sounding — not paused, buffering, or speaking a translation. */
  reciting: boolean;
  /** Seconds into the ayah track, quantised to {@link POSITION_STEP_SEC}. */
  position: number;
  /** The track's duration in seconds (0 until loaded). */
  duration: number;
  /** Mounted word-level readers of the current ayah — the driver ticks only while > 0. */
  wordDemand: number;
  /** Loaded Quran.com word timings by {@link segmentsKey}; `null` = none for that reciter / ayah. */
  segments: Readonly<Record<string, readonly WordTimingSegment[] | null>>;
};

/** Clock resolution: fine enough for word changes, coarse enough to keep writes ~20/s. */
export const POSITION_STEP_SEC = 0.05;

export const IDLE_RECITATION: RecitationFollowState = {
  ayahKey: null,
  reciterDir: null,
  reciting: false,
  position: 0,
  duration: 0,
  wordDemand: 0,
  segments: {},
};

export const recitationFollowStore = createStore<RecitationFollowState>(() => ({
  ...IDLE_RECITATION,
}));

export function quantizePosition(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.floor(seconds / POSITION_STEP_SEC) * POSITION_STEP_SEC;
}

/** `"2:255"` → `{ surah: 2, ayah: 255 }`; anything else → null. */
export function parseAyahKey(
  key: string | null | undefined,
): { surah: number; ayah: number } | null {
  if (!key) return null;
  const match = /^(\d+):(\d+)$/.exec(key);
  if (!match) return null;
  return { surah: Number(match[1]), ayah: Number(match[2]) };
}

export function segmentsKey(recitationId: number, surah: number, ayah: number): string {
  return `${recitationId}:${surah}:${ayah}`;
}

/**
 * The word timings for the playing ayah, or `undefined` while they load (the
 * reader falls back to an even split of the track meanwhile).
 */
export function segmentsFor(
  state: RecitationFollowState,
  surah: number,
  ayah: number,
): readonly WordTimingSegment[] | null | undefined {
  const id = state.reciterDir ? quranComRecitationId(state.reciterDir) : null;
  if (id == null) return null;
  return state.segments[segmentsKey(id, surah, ayah)];
}

const inflight = new Set<string>();

/**
 * Load (once) the Quran.com word timings for one ayah in the playing reciter.
 * Reciters without a Quran.com mapping, and failed loads, store `null` so the
 * highlight moves by an even split of the track instead.
 */
export function ensureRecitationSegments(reciterDir: string, surah: number, ayah: number): void {
  const id = quranComRecitationId(reciterDir);
  if (id == null) return;
  const key = segmentsKey(id, surah, ayah);
  if (key in recitationFollowStore.getState().segments || inflight.has(key)) return;
  inflight.add(key);
  const store = (value: readonly WordTimingSegment[] | null) => {
    inflight.delete(key);
    recitationFollowStore.setState((prev) => ({ segments: { ...prev.segments, [key]: value } }));
  };
  fetchAyahWordSegments(id, surah, ayah).then(
    (segments) => store(segments),
    () => store(null),
  );
}

export type WordRange = { start: number; end: number };

/**
 * Character ranges of an ayah's words, with the tokeniser notes and the mushaf
 * word map use (`splitAyahWords`): whitespace-separated, marks-only tokens
 * (waqf signs) skipped — so word `i` here is word `i` everywhere else.
 */
export function ayahWordRanges(text: string): WordRange[] {
  const out: WordRange[] = [];
  const pattern = /\S+/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (foldArabicWord(match[0]).length === 0) continue;
    out.push({ start: match.index, end: match.index + match[0].length });
  }
  return out;
}

/**
 * Split `text` around word `index` → `[before, word, after]`, or null when the
 * index is out of range (draw the text unchanged).
 */
export function splitAtWord(
  text: string,
  index: number | null | undefined,
): [string, string, string] | null {
  if (index == null || index < 0) return null;
  const range = ayahWordRanges(text)[index];
  if (!range) return null;
  return [text.slice(0, range.start), text.slice(range.start, range.end), text.slice(range.end)];
}

export type RecitedPiece = { text: string; recited: boolean };

/**
 * Tajweed / styled runs of one ayah → each run's pieces, with word `index`
 * (counted over the runs' joined text) cut out as `recited`. Cuts land on word
 * edges (next to whitespace), so Arabic joining inside a word is never split.
 * Null when the index is out of range.
 */
export function markRecitedWordInRuns(
  runs: readonly string[],
  index: number | null | undefined,
): RecitedPiece[][] | null {
  if (index == null || index < 0) return null;
  const range = ayahWordRanges(runs.join(""))[index];
  if (!range) return null;
  let offset = 0;
  return runs.map((run) => {
    const start = offset;
    const end = offset + run.length;
    offset = end;
    const from = Math.max(start, range.start);
    const to = Math.min(end, range.end);
    if (from >= to) return [{ text: run, recited: false }];
    const pieces: RecitedPiece[] = [];
    if (from > start) pieces.push({ text: run.slice(0, from - start), recited: false });
    pieces.push({ text: run.slice(from - start, to - start), recited: true });
    if (to < end) pieces.push({ text: run.slice(to - start), recited: false });
    return pieces;
  });
}
