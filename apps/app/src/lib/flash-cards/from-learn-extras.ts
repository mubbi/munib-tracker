import type {
  BattlesFigure,
  BattlesLessonCard,
  DurudItem,
  JahannamNameEntry,
  JannahGate,
  JannahPromisedEntry,
  LearnDuaOccasion,
  QuranGuideLetter,
  QuranGuideStory,
  SahabaProfile,
  SalahGuidePhrase,
  ZikrItem,
} from "@munib-tracker/shared/types";

import { fitsWhole, mcqsFromPairs, mcqsFromPairsBothWays } from "./from-pairs";
import type { StudyMcq } from "./types";

/**
 * Epithets that identify one person ("al-Siddiq", "Sword of Allah"). Honorifics
 * shared by many (“May Allah be pleased with him”) name nobody, so they are dropped.
 */
function distinctiveEpithets(people: readonly { epithet?: string }[]): Set<string> {
  const counts = new Map<string, number>();
  for (const person of people) {
    const epithet = person.epithet?.trim();
    if (epithet) counts.set(epithet, (counts.get(epithet) ?? 0) + 1);
  }
  return new Set(
    [...counts]
      .filter(([epithet, count]) => count === 1 && !/pleased with (him|her|them)/i.test(epithet))
      .map(([epithet]) => epithet),
  );
}

/**
 * Extra study cards from the structured parts of Learn hubs (gates, timelines,
 * figures, phrases, letters…) and from the adhkar / durood corpora. Every answer
 * is copied from bundled content — nothing here is authored.
 */

/** Jannah gates: which deed opens which gate (and the reverse). */
export function mcqsFromJannahGates(gates: readonly JannahGate[]): StudyMcq[] {
  return mcqsFromPairsBothWays({
    sourceId: "jannah",
    kind: "gate-deed",
    reverseKind: "gate-name",
    pairs: gates.map((gate) => ({ id: gate.id, cue: gate.name, answer: gate.deedSummary })),
    prompt: (name) => `Who enters Jannah through the “${name}”?`,
    reversePrompt: (deed) => `Which gate of Jannah is this: “${deed}”?`,
    categoryLabelKey: "flashCards.category.jannah",
  });
}

/** Those promised Jannah: name ↔ summary. */
export function mcqsFromJannahPromised(entries: readonly JannahPromisedEntry[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "jannah",
    kind: "promised",
    pairs: entries.map((entry) => ({
      id: entry.id,
      cue: entry.name,
      answer: entry.summary,
      explanation: entry.note ? `${entry.summary} ${entry.note}` : entry.summary,
    })),
    prompt: (name) => `Who are “${name}”?`,
    categoryLabelKey: "flashCards.category.jannah",
  });
}

/** Qur'anic names of Jahannam → meaning. */
export function mcqsFromJahannamNames(names: readonly JahannamNameEntry[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "jahannam",
    kind: "name-meaning",
    pairs: names.map((entry) => ({
      id: entry.id,
      cue:
        entry.transliteration && entry.transliteration !== entry.name
          ? `${entry.transliteration} (${entry.name})`
          : entry.name,
      answer: entry.meaning,
      explanation: entry.quran?.label
        ? `${entry.meaning} — ${entry.quran.label}. ${entry.context}`
        : `${entry.meaning}. ${entry.context}`,
    })),
    prompt: (name) => `What does the Qur'anic name ${name} mean?`,
    categoryLabelKey: "flashCards.category.jahannam",
  });
}

/** Battle figures: who played which role. */
export function mcqsFromBattlesFigures(figures: readonly BattlesFigure[]): StudyMcq[] {
  const epithets = distinctiveEpithets(figures);
  return mcqsFromPairsBothWays({
    sourceId: "battles",
    kind: "figure-role",
    reverseKind: "figure-name",
    pairs: figures.map((figure) => ({
      id: figure.id,
      cue:
        figure.epithet && epithets.has(figure.epithet.trim())
          ? `${figure.name} (${figure.epithet.trim()})`
          : figure.name,
      answer: figure.role,
      explanation: figure.summary,
    })),
    prompt: (name) => `What was the role of ${name} in the battles?`,
    reversePrompt: (role) => `Who is described as: “${role}”?`,
    categoryLabelKey: "flashCards.category.battles",
  });
}

/** Battle lessons: which battle taught this lesson. */
export function mcqsFromBattlesLessons(cards: readonly BattlesLessonCard[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "battles",
    kind: "lesson-battle",
    pairs: cards.map((card) => ({
      id: card.id,
      cue: card.lesson,
      answer: card.battleTitle,
      explanation: `${card.lesson} ${card.detail}`,
    })),
    prompt: (lesson) => `Which battle teaches this lesson: “${lesson}”?`,
    categoryLabelKey: "flashCards.category.battles",
  });
}

/** Qur'an guide stories: which prophet a story belongs to. */
export function mcqsFromQuranStories(stories: readonly QuranGuideStory[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "learnQuran",
    kind: "story-prophet",
    pairs: stories.map((story) => ({
      id: story.id,
      cue: story.summary,
      answer: story.prophetName,
      explanation: `${story.title}. ${story.summary}`,
    })),
    prompt: (summary) => `Whose story in the Qur'an is this: “${summary}”?`,
    categoryLabelKey: "flashCards.category.learnQuran",
    extraDistractors: ["Musa", "Isa", "Ibrahim", "Yusuf", "Nuh", "Yunus", "Sulayman", "Dawud"],
  });
}

/** Arabic letters: glyph → name, and name → glyph. */
export function mcqsFromQuranLetters(letters: readonly QuranGuideLetter[]): StudyMcq[] {
  return mcqsFromPairsBothWays({
    sourceId: "learnQuran",
    kind: "letter-name",
    reverseKind: "letter-glyph",
    pairs: letters.map((letter) => ({
      id: letter.id,
      cue: letter.letter,
      answer: letter.name,
      explanation: `${letter.letter} — ${letter.name} (${letter.transliteration}). ${letter.pronunciation}`,
    })),
    prompt: (glyph) => `What is the name of the Arabic letter ${glyph}?`,
    reversePrompt: (name) => `Which Arabic letter is “${name}”?`,
    categoryLabelKey: "flashCards.category.learnQuran",
  });
}

/**
 * Salah phrases: what each phrase means, and when it is said. Phrases whose
 * transliteration is too long to quote are asked by their title instead (and get
 * no "when" card — the title already says when).
 */
export function mcqsFromSalahPhrases(phrases: readonly SalahGuidePhrase[]): StudyMcq[] {
  const quotable = phrases.filter((phrase) => fitsWhole(phrase.transliteration, 70));
  const byTitle = phrases.filter((phrase) => !fitsWhole(phrase.transliteration, 70));
  const meaningOf = (phrase: SalahGuidePhrase) => ({
    id: phrase.id,
    answer: phrase.translation,
    explanation: phrase.reference
      ? `${phrase.translation} (${phrase.reference})`
      : phrase.meaning || phrase.translation,
  });
  const meaning = mcqsFromPairs({
    sourceId: "salahGuide",
    kind: "phrase-meaning",
    pairs: [
      ...quotable.map((phrase) => ({ ...meaningOf(phrase), cue: `“${phrase.transliteration}”` })),
      ...byTitle.map((phrase) => ({
        ...meaningOf(phrase),
        cue: `the words said ${phrase.title.toLowerCase()}`,
      })),
    ],
    prompt: (cue) => `What is the meaning of ${cue}?`,
    categoryLabelKey: "flashCards.category.salahGuide",
  });
  const when = mcqsFromPairs({
    sourceId: "salahGuide",
    kind: "phrase-when",
    pairs: quotable.map((phrase) => ({
      id: phrase.id,
      cue: phrase.transliteration,
      answer: phrase.when,
      explanation: `${phrase.title}: ${phrase.when}`,
    })),
    prompt: (cue) => `When do you say “${cue}”?`,
    categoryLabelKey: "flashCards.category.salahGuide",
  });
  return [...meaning, ...when];
}

/** Dua occasions → what they cover. */
export function mcqsFromDuaOccasions(occasions: readonly LearnDuaOccasion[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "learnDua",
    kind: "occasion",
    pairs: occasions.map((occasion) => ({
      id: occasion.id,
      cue: occasion.title,
      answer: occasion.summary,
    })),
    prompt: (title) => `Which dua guidance fits “${title}”?`,
    categoryLabelKey: "flashCards.category.learnDua",
  });
}

/** Sahaba known by a title of their own (“al-Siddiq”, “al-Faruq”…). */
export function mcqsFromSahabaDetails(profiles: readonly SahabaProfile[]): StudyMcq[] {
  const epithets = distinctiveEpithets(profiles);
  return mcqsFromPairs({
    sourceId: "sahaba",
    kind: "epithet",
    pairs: profiles
      .filter((profile) => profile.epithet && epithets.has(profile.epithet.trim()))
      .map((profile) => ({
        id: profile.id,
        cue: profile.epithet ?? "",
        answer: profile.name,
        explanation: profile.summary,
      })),
    prompt: (epithet) => `Which companion was known as “${epithet}”?`,
    categoryLabelKey: "flashCards.category.sahaba",
  });
}

/** Adhkar: the meaning of each remembrance, and its stated virtue. */
export function mcqsFromZikr(items: readonly ZikrItem[]): StudyMcq[] {
  const usable = items.filter((item) => item.title.trim() && item.translation.trim());
  const meaning = mcqsFromPairs({
    sourceId: "zikr",
    kind: "meaning",
    pairs: usable.map((item) => ({
      id: item.id,
      cue:
        item.transliteration.trim() && fitsWhole(item.transliteration, 70)
          ? item.transliteration
          : item.title,
      answer: item.translation,
      explanation: item.reference ? `${item.translation} (${item.reference})` : item.translation,
    })),
    prompt: (cue) => `What is the meaning of the zikr “${cue}”?`,
    categoryLabelKey: "flashCards.category.zikr",
  });
  // Virtue cards only where the stated virtue fits a card whole — a cut-off
  // virtue could misstate the reward.
  const virtue = mcqsFromPairs({
    sourceId: "zikr",
    kind: "virtue",
    pairs: usable
      .filter((item) => item.virtues && fitsWhole(item.virtues))
      .map((item) => ({
        id: item.id,
        cue: item.title,
        answer: item.virtues ?? "",
        explanation: item.reference ? `${item.virtues} (${item.reference})` : item.virtues,
      })),
    prompt: (title) => `What virtue is reported for “${title}”?`,
    categoryLabelKey: "flashCards.category.zikr",
  });
  return [...meaning, ...virtue];
}

/**
 * Duroods: which report on the virtue of salawat comes from which source. The
 * salawat wordings themselves open identically, so they make ambiguous options —
 * only whole, short virtue reports are used.
 */
export function mcqsFromDuroods(items: readonly DurudItem[]): StudyMcq[] {
  return mcqsFromPairs({
    sourceId: "duroods",
    kind: "virtue-source",
    pairs: items
      .filter((item) => item.kind === "virtue" && fitsWhole(item.translation))
      .map((item) => ({
        id: item.id,
        cue: item.reference?.trim() || item.title,
        answer: item.translation,
        explanation: `${item.translation} (${item.reference?.trim() || item.title})`,
      })),
    prompt: (source) => `Which report on sending salawat is from ${source}?`,
    categoryLabelKey: "flashCards.category.duroods",
  });
}
