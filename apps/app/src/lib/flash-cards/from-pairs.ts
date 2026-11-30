import { buildMcq, condenseText, FLASH_OPTION_MAX } from "./mcq-helpers";
import type { StudyMcq, StudySourceId } from "./types";

/** One cue → answer fact drawn from bundled Learn content (never invented). */
export type StudyPair = {
  id: string;
  /** What the prompt shows (a name, a phrase, an event title…). */
  cue: string;
  /** The single correct answer; other items' answers become the distractors. */
  answer: string;
  /** Shown after answering; defaults to `answer`. */
  explanation?: string;
};

type PairCardsInput = {
  sourceId: StudySourceId;
  /** Id segment that keeps each template's ids unique (`<source>:<kind>:<item>`). */
  kind: string;
  pairs: readonly StudyPair[];
  prompt: (cue: string) => string;
  categoryLabelKey?: string;
  /** Extra distractor candidates when the corpus itself is small. */
  extraDistractors?: readonly string[];
};

/**
 * Generic recognition cards: for every pair, ask for its answer among the answers
 * of the other pairs. Needs at least four distinct answers to build 4-option cards.
 */
export function mcqsFromPairs({
  sourceId,
  kind,
  pairs,
  prompt,
  categoryLabelKey,
  extraDistractors = [],
}: PairCardsInput): StudyMcq[] {
  const usable = pairs.filter((pair) => pair.cue.trim() && pair.answer.trim());
  if (usable.length < 2) return [];
  const pool = [...usable.map((pair) => pair.answer), ...extraDistractors];
  if (new Set(pool.map((item) => condenseText(item))).size < 4) return [];

  const out: StudyMcq[] = [];
  for (const pair of usable) {
    const card = buildMcq({
      id: `${sourceId}:${kind}:${pair.id}`,
      sourceId,
      prompt: prompt(pair.cue.trim()),
      correct: pair.answer,
      distractorPool: pool,
      explanation: pair.explanation?.trim() || pair.answer,
      categoryLabelKey,
    });
    if (card) out.push(card);
  }
  return out;
}

/** Both directions of a pair set: cue → answer and answer → cue. */
export function mcqsFromPairsBothWays(
  input: PairCardsInput & { reverseKind: string; reversePrompt: (answer: string) => string },
): StudyMcq[] {
  const forward = mcqsFromPairs(input);
  const reverse = mcqsFromPairs({
    sourceId: input.sourceId,
    kind: input.reverseKind,
    // Reverse cards quote the answer in the prompt, so only short answers qualify.
    pairs: input.pairs
      .filter((pair) => condenseText(pair.answer, 80) === pair.answer.trim())
      .map((pair) => ({
        id: pair.id,
        cue: pair.answer,
        answer: pair.cue,
        explanation: pair.explanation,
      })),
    prompt: input.reversePrompt,
    categoryLabelKey: input.categoryLabelKey,
  });
  return [...forward, ...reverse];
}

/** Event with an (approximate) date — seerah, history, battles, Qur'an revelation. */
export type DatedEvent = {
  id: string;
  title: string;
  year: number;
  ah?: number;
  body?: string;
};

function formatEventDate(event: Pick<DatedEvent, "year" | "ah">): string {
  if (event.year < 0) return `${Math.abs(event.year)} BCE`;
  return event.ah != null && event.ah > 0
    ? `${event.year} CE (${event.ah} AH)`
    : `${event.year} CE`;
}

/** "Approximately when did … happen?" — distractors are the dates of the other events. */
export function mcqsFromDatedEvents(
  sourceId: StudySourceId,
  events: readonly DatedEvent[],
  categoryLabelKey?: string,
): StudyMcq[] {
  return mcqsFromPairs({
    sourceId,
    kind: "event-date",
    pairs: events
      .filter((event) => Number.isFinite(event.year) && event.year !== 0)
      .map((event) => ({
        id: event.id,
        cue: event.title,
        answer: formatEventDate(event),
        explanation: event.body
          ? `${formatEventDate(event)} — ${event.body}`
          : `${event.title}: ${formatEventDate(event)}.`,
      })),
    prompt: (title) => `Approximately when did “${title}” take place?`,
    categoryLabelKey,
  });
}

/** Event with a place — "Where did … take place?". */
export function mcqsFromEventLocations(
  sourceId: StudySourceId,
  events: readonly { id: string; title: string; location?: string; body?: string }[],
  categoryLabelKey?: string,
): StudyMcq[] {
  return mcqsFromPairs({
    sourceId,
    kind: "event-place",
    pairs: events
      .filter((event) => event.location?.trim())
      .map((event) => ({
        id: event.id,
        cue: event.title,
        answer: event.location?.trim() ?? "",
        explanation: event.body ? `${event.location} — ${event.body}` : event.location,
      })),
    prompt: (title) => `Where did “${title}” take place?`,
    categoryLabelKey,
  });
}

/** Keep only answers that fit a flash card whole (no meaning lost to “…”). */
export function fitsWhole(text: string, max = FLASH_OPTION_MAX): boolean {
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 && cleaned.length <= max;
}
