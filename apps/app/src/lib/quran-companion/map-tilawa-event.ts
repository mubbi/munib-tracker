import type { CheckerEvent, EngineEvent, PositionCandidate, PositionEvent } from "@tilawa/core";

import type { CompanionEvent, VerseCandidateGuess, WordVerdictKind } from "./types";

/**
 * Maps `@tilawa/core` 2.x event schema v1 (`capabilities`, `position`, `checker`)
 * onto the app's {@link CompanionEvent} union (§8). Type-only imports: Jest and
 * the reader bundle never load the engine. The tests replay events recorded from
 * the real engine (`__fixtures__/tilawa-v1-events.json`).
 *
 * Schema v1 (docs/api.md upstream): `WordRef.word` is 1-based over the ayah's
 * Uthmani words in `ref-v3`; app engine words are 0-based, so every index is
 * shifted by one here and nowhere else.
 *
 * Practice (one known ayah per take, a memorization session): {@link createTakeMapper}.
 * - A word is **heard** once a `locked` position has reached it inside the take's
 *   ayah (`span.start` … `observed[0].word`) — or, on a one-word ayah only, a sure
 *   `acquiring` one ({@link isSureOneWordStart}). Words the tracker jumped over stay
 *   unheard, and the reducer shows a gap before the furthest heard word as
 *   "not sure" — never red without a checker decision.
 * - A `checker` mistake moves a word: `confirmed` wrong word → "said
 *   differently", confirmed omission / skipped passage → "not said", `uncertain`
 *   → "not sure", `resolved` → back to heard (a self-correction). `suspected` is
 *   the checker's working state and is not shown, except an omission marked
 *   `due` (the reciter read on past it): the schema says to show that as a word
 *   still owed and take it down if it ends `resolved` or `uncertain`.
 * - Until the listener's D11 proof allows it (`confirmedMismatchEnabled`, per
 *   engine build in `recitation-models.json`), "said differently" and "not said"
 *   degrade to "not sure".
 * - `added_word` (said, but not in the ayah) → `extra`, once, when confirmed.
 * - `position.withdrawn` (the tracker re-placed the take's start) → `unheard`.
 *
 * Free recitation (recite-to-find, D68): {@link createFreeMapper}.
 */

const MEMORIZATION_CLASSES = new Set([
  "wrong_word",
  "omitted_word",
  "added_word",
  "skipped_passage",
]);
const OMISSIONS = new Set(["omitted_word", "skipped_passage"]);

/** At most this many guesses go into one `verseCandidates` (the reducer ranks the rest away). */
export const MAX_FREE_CANDIDATES = 5;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

type Ref = { surah?: unknown; ayah?: unknown; word?: unknown } | null | undefined;

/** A schema-v1 `WordRef`: 1-based surah, ayah and word. */
function isWordRef(value: Ref): value is { surah: number; ayah: number; word: number } {
  return (
    !!value &&
    isNumber(value.surah) &&
    isNumber(value.ayah) &&
    isNumber(value.word) &&
    value.surah >= 1 &&
    value.surah <= 114 &&
    value.ayah >= 1 &&
    value.word >= 1
  );
}

/** Engine confidences are 0..1; clamp anything outside (or missing) into range. */
function unit(value: unknown): number {
  return isNumber(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function bestCandidate(event: PositionEvent): PositionCandidate | null {
  const top = Array.isArray(event.observed) ? event.observed[0] : undefined;
  return top && isWordRef(top.word) ? top : null;
}

/**
 * 0-based words of `surah:ayah` the candidate covers, from where its span enters
 * the ayah to its current word. A span that started in an earlier ayah enters at
 * the first word.
 */
function wordsInAyah(candidate: PositionCandidate, surah: number, ayah: number): number[] {
  const { word, span } = candidate;
  if (word.surah !== surah || word.ayah !== ayah) return [];
  const start = span?.start;
  const first =
    isWordRef(start) && start.surah === surah && start.ayah === ayah
      ? Math.min(start.word, word.word)
      : 1;
  return Array.from({ length: word.word - first + 1 }, (_, k) => first - 1 + k);
}

export type TakeMapperOptions = {
  surah: number;
  ayah: number;
  /** Engine words in the ayah (`ref-v3` `w`), for `position.totalWords`. */
  totalWords: number;
  /** Whether this engine build may mark "said differently" / "not said" (D11). */
  confirmedMismatchEnabled: boolean;
};

export type TakeMapper = {
  /** One engine event → the app events it causes (verdicts before the cursor). */
  push(event: EngineEvent): CompanionEvent[];
};

/** Confidence of an `acquiring` position that counts on a one-word ayah (measured: 1.0). */
export const ONE_WORD_ACQUIRING_CONFIDENCE = 0.9;

/**
 * A one-word ayah (disconnected letters such as الٓمٓ 2:1, يسٓ 36:1) never reaches
 * `locked` in a one-ayah memorization session: the tracker locks on a continuation,
 * and there is none. It stays `acquiring` on that word at confidence 1.0, while
 * reciting anything else gives `ambiguous` (measured 2026-12-22, `@tilawa/core`
 * 2.5.1). So on a one-word ayah only, a sure `acquiring` counts as heard.
 */
function isSureOneWordStart(event: PositionEvent, candidate: PositionCandidate | null): boolean {
  return (
    event.state === "acquiring" &&
    candidate != null &&
    candidate.word.word === 1 &&
    unit(candidate.confidence) >= ONE_WORD_ACQUIRING_CONFIDENCE
  );
}

type Flag = { word: number; verdict: WordVerdictKind };

const RANK: Record<WordVerdictKind, number> = {
  wrong: 4,
  skipped: 3,
  unsure: 2,
  unheard: 1,
  heard: 0,
};

/** Practice: one memorization session over one known ayah (see the module comment). */
export function createTakeMapper(options: TakeMapperOptions): TakeMapper {
  const { surah, ayah, totalWords, confirmedMismatchEnabled } = options;
  /** 0-based engine words a locked position reached. */
  const heard = new Set<number>();
  /** Words a tracker re-placement took back. */
  const withdrawn = new Set<number>();
  /** Open checker decisions shown on a word, by checker id. */
  const flags = new Map<string, Flag>();
  /** Checker ids already turned into an `extra`. */
  const extras = new Set<string>();
  /** The verdict last sent per word. */
  const sent = new Map<number, WordVerdictKind>();

  const inTake = (ref: Ref) => isWordRef(ref) && ref.surah === surah && ref.ayah === ayah;

  const verdictOf = (word: number): WordVerdictKind | undefined => {
    let worst: WordVerdictKind | undefined;
    for (const flag of flags.values()) {
      if (flag.word === word && (worst === undefined || RANK[flag.verdict] > RANK[worst])) {
        worst = flag.verdict;
      }
    }
    if (worst) return worst;
    if (heard.has(word)) return "heard";
    return withdrawn.has(word) && sent.has(word) ? "unheard" : undefined;
  };

  /** The verdicts that changed since the last call, as one `verdicts` event. */
  const changed = (): CompanionEvent[] => {
    const words = new Set<number>([...heard, ...withdrawn, ...sent.keys()]);
    for (const flag of flags.values()) words.add(flag.word);
    const out: { engineWord: number; verdict: WordVerdictKind }[] = [];
    for (const word of [...words].sort((a, b) => a - b)) {
      const verdict = verdictOf(word);
      if (!verdict || sent.get(word) === verdict) continue;
      sent.set(word, verdict);
      out.push({ engineWord: word, verdict });
    }
    return out.length ? [{ type: "verdicts", surah, ayah, words: out }] : [];
  };

  const onPosition = (event: PositionEvent): CompanionEvent[] => {
    for (const ref of Array.isArray(event.withdrawn) ? event.withdrawn : []) {
      if (!inTake(ref)) continue;
      heard.delete(ref.word - 1);
      withdrawn.add(ref.word - 1);
    }
    const candidate = bestCandidate(event);
    const top =
      event.state === "locked" || (totalWords === 1 && isSureOneWordStart(event, candidate))
        ? candidate
        : null;
    if (!top || !inTake(top.word)) return changed();
    for (const word of wordsInAyah(top, surah, ayah)) {
      heard.add(word);
      withdrawn.delete(word);
    }
    const verdicts = changed();
    // Only words whose verdict is "heard": a flagged word must not read as matched.
    const matched = [...heard].filter((w) => verdictOf(w) === "heard").sort((a, b) => a - b);
    return [
      ...verdicts,
      {
        type: "position",
        surah,
        ayah,
        engineWord: top.word.word - 1,
        totalWords,
        matched,
      },
    ];
  };

  const onChecker = (event: CheckerEvent): CompanionEvent[] => {
    if (!MEMORIZATION_CLASSES.has(event.errorClass) || typeof event.id !== "string") return [];
    if (!inTake(event.location)) return [];
    const word = event.location.word - 1;
    if (event.errorClass === "added_word") {
      if (event.state !== "confirmed" || extras.has(event.id)) return [];
      extras.add(event.id);
      return [{ type: "extra", surah, ayah, engineWord: word }];
    }
    const omission = OMISSIONS.has(event.errorClass);
    const firm: WordVerdictKind = omission ? "skipped" : "wrong";
    const shown: WordVerdictKind = confirmedMismatchEnabled ? firm : "unsure";
    switch (event.state) {
      case "confirmed":
        flags.set(event.id, { word, verdict: shown });
        break;
      case "uncertain":
        flags.set(event.id, { word, verdict: "unsure" });
        break;
      case "resolved":
        flags.delete(event.id);
        break;
      case "suspected":
        if (omission && event.due === true) flags.set(event.id, { word, verdict: shown });
        break;
      default:
        return [];
    }
    return changed();
  };

  return {
    push(event) {
      switch (event?.type) {
        case "position":
          return onPosition(event);
        case "checker":
          return onChecker(event);
        default:
          return [];
      }
    },
  };
}

/** A locked candidate this far into an ayah confirms it (its last word was reached). */
function reachedEnd(candidate: PositionCandidate, wordsIn: (s: number, a: number) => number) {
  const total = wordsIn(candidate.word.surah, candidate.word.ayah);
  return total > 0 && candidate.word.word >= total;
}

export type FreeMapper = {
  push(event: EngineEvent): CompanionEvent[];
  /**
   * The ayahs the take recited, in order (`ayahsRecited` from `@tilawa/core`,
   * passed in so this module stays engine-free), with the best locked
   * confidence seen for each.
   */
  finish(recited: readonly { surah: number; ayah: number }[]): CompanionEvent[];
};

/**
 * Free recitation (recite-to-find, D68), a free-recitation session:
 * - `locked` → `position` (the ayah and the words heard in it) and, once the
 *   tracker has reached an ayah's last word, `verseMatch` for it — also for every
 *   earlier ayah the same locked span covered in full (an opening ayah shared by
 *   several surahs only settles once the next ayah locks it);
 * - `ambiguous` / `acquiring` with candidates → `verseCandidates` (best first,
 *   at most {@link MAX_FREE_CANDIDATES} distinct ayahs);
 * - the end of the take → `verseSequence`.
 */
export function createFreeMapper(wordsIn: (surah: number, ayah: number) => number): FreeMapper {
  const confirmed = new Map<string, number>();
  const key = (s: number, a: number) => `${s}:${a}`;

  /** Each ayah is confirmed once; later locks only raise the confidence `finish` reports. */
  const confirm = (surah: number, ayah: number, confidence: number): CompanionEvent[] => {
    const k = key(surah, ayah);
    const prev = confirmed.get(k);
    confirmed.set(k, Math.max(prev ?? 0, confidence));
    return prev === undefined ? [{ type: "verseMatch", surah, ayah, confidence }] : [];
  };

  const onLocked = (top: PositionCandidate): CompanionEvent[] => {
    const { surah, ayah } = top.word;
    const confidence = unit(top.confidence);
    const out: CompanionEvent[] = [
      {
        type: "position",
        surah,
        ayah,
        engineWord: top.word.word - 1,
        totalWords: wordsIn(surah, ayah),
        matched: wordsInAyah(top, surah, ayah),
      },
    ];
    const start = top.span?.start;
    if (isWordRef(start) && start.surah === surah && start.ayah < ayah) {
      // Earlier ayahs this span covered from their first word to their last.
      for (let a = start.word === 1 ? start.ayah : start.ayah + 1; a < ayah; a++) {
        out.push(...confirm(surah, a, confidence));
      }
    }
    if (reachedEnd(top, wordsIn)) out.push(...confirm(surah, ayah, confidence));
    return out;
  };

  const onCandidates = (event: PositionEvent): CompanionEvent[] => {
    const list = [
      ...(Array.isArray(event.observed) ? event.observed : []),
      ...(Array.isArray(event.hypotheses) ? event.hypotheses : []),
    ];
    const seen = new Set<string>();
    const candidates: VerseCandidateGuess[] = [];
    for (const c of list) {
      if (!c || !isWordRef(c.word)) continue;
      const k = key(c.word.surah, c.word.ayah);
      if (seen.has(k)) continue;
      seen.add(k);
      candidates.push({ surah: c.word.surah, ayah: c.word.ayah, confidence: unit(c.confidence) });
      if (candidates.length >= MAX_FREE_CANDIDATES) break;
    }
    if (!candidates.length) return [];
    return [{ type: "verseCandidates", candidates, stable: false, final: false }];
  };

  return {
    push(event) {
      if (event?.type !== "position") return [];
      if (event.state === "locked") {
        const top = bestCandidate(event);
        return top ? onLocked(top) : [];
      }
      if (event.state === "ambiguous" || event.state === "acquiring") return onCandidates(event);
      return [];
    },
    finish(recited) {
      const verses = recited
        .filter((r) => isWordRef({ ...r, word: 1 }))
        .map((r) => ({
          surah: r.surah,
          ayah: r.ayah,
          confidence: confirmed.get(key(r.surah, r.ayah)) ?? 0,
        }));
      return [{ type: "verseSequence", verses }];
    },
  };
}
