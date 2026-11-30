import { TRAVEL_RAKATS } from "@munib-tracker/shared/content/travel-guide";
import type { Href } from "expo-router";

import {
  ensureAqeedahContent,
  getAqeedahGlossary,
  getAqeedahTopics,
  isAqeedahContentReady,
} from "@/lib/aqeedah";
import {
  ensureBattlesContent,
  getBattlesFigures,
  getBattlesGlossary,
  getBattlesLessonCards,
  getBattlesTimeline,
  getBattlesTopics,
  isBattlesContentReady,
} from "@/lib/battles";
import { ensureEidGuideContent, getEidGuideTopics } from "@/lib/eid-guide";
import { ensureFidyahGuideContent, getFidyahGuideTopics } from "@/lib/fidyah-guide";
import { ensureFridayGuideContent, getFridayGuideTopics } from "@/lib/friday-guide";
import {
  ensureHajjGuideContent,
  getHajjGuideTopics,
  isHajjGuideContentReady,
} from "@/lib/hajj-guide";
import { ensureIslamicFinanceContent, getIslamicFinanceTopics } from "@/lib/islamic-finance";
import {
  ensureIslamicHistoryContent,
  getIslamicHistoryEvents,
  isIslamicHistoryContentReady,
} from "@/lib/islamic-history";
import {
  ensureJahannamContent,
  getJahannamNames,
  getJahannamTopics,
  isJahannamContentReady,
} from "@/lib/jahannam";
import { ensureJanazahGuideContent, getJanazahGuideTopics } from "@/lib/janazah-guide";
import {
  ensureJannahContent,
  getJannahGates,
  getJannahPromised,
  getJannahTopics,
  isJannahContentReady,
} from "@/lib/jannah";
import {
  ensureLastDayContent,
  getLastDayQuiz,
  getLastDayTimeline,
  getLastDayTopics,
  isLastDayContentReady,
} from "@/lib/last-day";
import { ensureLaylatAlQadrContent, getLaylatAlQadrTopics } from "@/lib/laylat-al-qadr";
import {
  ensureLearnDuaContent,
  getLearnDuaOccasions,
  getLearnDuaTopics,
  isLearnDuaContentReady,
} from "@/lib/learn-dua";
import { ensureNewMuslimContent, getNewMuslimTopics } from "@/lib/new-muslim";
import {
  ensureProphetsContent,
  getProphetsTimeline,
  getProphetsTopics,
  isProphetsContentReady,
} from "@/lib/prophets";
import {
  ensureQuranGuideContent,
  getQuranGuideLetters,
  getQuranGuideQuiz,
  getQuranGuideStories,
  getQuranGuideTajweedLessons,
  getQuranGuideThemes,
  getQuranGuideTimeline,
  getQuranGuideTopics,
  getQuranGuideVocabulary,
  isQuranGuideContentReady,
} from "@/lib/quran-guide";
import { ensureRuqyahContent, getRuqyahTopics } from "@/lib/ruqyah";
import { ensureSahabaContent, getSahabaProfiles, isSahabaContentReady } from "@/lib/sahaba";
import {
  ensureSalahGuideContent,
  getSalahGuidePhrases,
  getSalahGuideQuiz,
  getSalahGuideTopics,
  isSalahGuideContentReady,
} from "@/lib/salah-guide";
import { ensureSeerahContent, getSeerahEvents, isSeerahContentReady } from "@/lib/seerah";
import { ensureTaharahContent, getTaharahTopics, isTaharahContentReady } from "@/lib/taharah";
import { ensureWhiteDaysGuideContent, getWhiteDaysGuideTopics } from "@/lib/white-days-guide";

import {
  mcqsFromLastDayQuiz,
  mcqsFromQuranGuideQuiz,
  mcqsFromSalahGuideQuiz,
} from "./from-existing-quizzes";
import { mcqsFromGlossary } from "./from-glossary";
import { mcqsFromHajj, mcqsFromTravelRakats } from "./from-hajj-travel";
import {
  mcqsFromBattlesFigures,
  mcqsFromBattlesLessons,
  mcqsFromDuaOccasions,
  mcqsFromJahannamNames,
  mcqsFromJannahGates,
  mcqsFromJannahPromised,
  mcqsFromQuranLetters,
  mcqsFromQuranStories,
  mcqsFromSahabaDetails,
  mcqsFromSalahPhrases,
} from "./from-learn-extras";
import { mcqsFromNamedSummaries, mcqsFromProfiles } from "./from-named-summaries";
import { mcqsFromDatedEvents, mcqsFromEventLocations } from "./from-pairs";
import { mcqsFromTopics } from "./from-topics";
import type { GLOBAL_STUDY_SOURCES, StudyMcq, StudySourceId } from "./types";

export type LearnQuizSectionId = Exclude<StudySourceId, (typeof GLOBAL_STUDY_SOURCES)[number]>;

export type LearnSectionDef = {
  id: LearnQuizSectionId;
  route: Href;
  /**
   * Scored-quiz route (`<hub>/quiz`). Every Learn hub has one; the global corpora
   * (names, hadith, Qur'an meta, duas, adhkar, duroods, zakat) feed only the deck.
   */
  quizPath: Href;
  /** Primary i18n namespace for quiz chrome (eyebrow falls back to common). */
  i18nNamespace: string;
  ensure: () => Promise<unknown>;
  isReady: () => boolean;
  collect: () => StudyMcq[];
};

function alwaysReady(): boolean {
  return true;
}

function noopEnsure(): Promise<void> {
  return Promise.resolve();
}

/** Authored questions lead when there are enough of them; generated cards follow. */
function withAuthored(authored: StudyMcq[], generated: StudyMcq[]): StudyMcq[] {
  return authored.length >= 4 ? [...authored, ...generated] : generated;
}

export const LEARN_QUIZ_SECTIONS: LearnSectionDef[] = [
  {
    id: "salahGuide",
    route: "/salah-guide" as Href,
    quizPath: "/salah-guide/quiz" as Href,
    i18nNamespace: "salahGuide",
    ensure: ensureSalahGuideContent,
    isReady: isSalahGuideContentReady,
    collect: () =>
      withAuthored(mcqsFromSalahGuideQuiz(getSalahGuideQuiz()), [
        ...mcqsFromTopics("salahGuide", getSalahGuideTopics(), "flashCards.category.salahGuide"),
        ...mcqsFromSalahPhrases(getSalahGuidePhrases()),
      ]),
  },
  {
    id: "jannah",
    route: "/jannah" as Href,
    quizPath: "/jannah/quiz" as Href,
    i18nNamespace: "jannah",
    ensure: ensureJannahContent,
    isReady: isJannahContentReady,
    collect: () => [
      ...mcqsFromTopics("jannah", getJannahTopics(), "flashCards.category.jannah"),
      ...mcqsFromJannahGates(getJannahGates()),
      ...mcqsFromJannahPromised(getJannahPromised()),
    ],
  },
  {
    id: "lastDay",
    route: "/last-day" as Href,
    quizPath: "/last-day/quiz" as Href,
    i18nNamespace: "lastDay",
    ensure: ensureLastDayContent,
    isReady: isLastDayContentReady,
    collect: () =>
      withAuthored(mcqsFromLastDayQuiz(getLastDayQuiz()), [
        ...mcqsFromTopics("lastDay", getLastDayTopics(), "flashCards.category.lastDay"),
        ...mcqsFromNamedSummaries("lastDay", getLastDayTimeline(), "flashCards.category.lastDay"),
      ]),
  },
  {
    id: "jahannam",
    route: "/jahannam" as Href,
    quizPath: "/jahannam/quiz" as Href,
    i18nNamespace: "jahannam",
    ensure: ensureJahannamContent,
    isReady: isJahannamContentReady,
    collect: () => [
      ...mcqsFromTopics("jahannam", getJahannamTopics(), "flashCards.category.jahannam"),
      ...mcqsFromJahannamNames(getJahannamNames()),
    ],
  },
  {
    id: "battles",
    route: "/battles" as Href,
    quizPath: "/battles/quiz" as Href,
    i18nNamespace: "battles",
    ensure: ensureBattlesContent,
    isReady: isBattlesContentReady,
    collect: () => [
      ...mcqsFromTopics("battles", getBattlesTopics(), "flashCards.category.battles"),
      ...mcqsFromGlossary(
        "battles",
        getBattlesGlossary().map((g) => ({
          id: g.id,
          term: g.term,
          definition: g.definition,
        })),
        "flashCards.category.battles",
      ),
      ...mcqsFromDatedEvents("battles", getBattlesTimeline(), "flashCards.category.battles"),
      ...mcqsFromEventLocations("battles", getBattlesTimeline(), "flashCards.category.battles"),
      ...mcqsFromBattlesFigures(getBattlesFigures()),
      ...mcqsFromBattlesLessons(getBattlesLessonCards()),
    ],
  },
  {
    id: "learnQuran",
    route: "/learn-quran" as Href,
    quizPath: "/learn-quran/quiz" as Href,
    i18nNamespace: "learnQuran",
    ensure: ensureQuranGuideContent,
    isReady: isQuranGuideContentReady,
    collect: () =>
      withAuthored(mcqsFromQuranGuideQuiz(getQuranGuideQuiz()), [
        ...mcqsFromTopics(
          "learnQuran",
          getQuranGuideTopics().filter((t) => !t.comingSoon),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromGlossary(
          "learnQuran",
          getQuranGuideVocabulary().map((v) => ({
            id: v.id,
            term: v.transliteration || v.arabic,
            definition: v.meaning,
          })),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromTopics(
          "learnQuran",
          getQuranGuideThemes().map((theme) => ({ ...theme, id: `theme-${theme.id}` })),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromTopics(
          "learnQuran",
          getQuranGuideTajweedLessons().map((lesson) => ({
            ...lesson,
            id: `tajweed-${lesson.id}`,
          })),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromNamedSummaries(
          "learnQuran",
          getQuranGuideTimeline(),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromDatedEvents(
          "learnQuran",
          getQuranGuideTimeline(),
          "flashCards.category.learnQuran",
        ),
        ...mcqsFromQuranStories(getQuranGuideStories()),
        ...mcqsFromQuranLetters(getQuranGuideLetters()),
      ]),
  },
  {
    id: "taharah",
    route: "/taharah" as Href,
    quizPath: "/taharah/quiz" as Href,
    i18nNamespace: "taharah",
    ensure: ensureTaharahContent,
    isReady: isTaharahContentReady,
    collect: () => mcqsFromTopics("taharah", getTaharahTopics(), "flashCards.category.taharah"),
  },
  {
    id: "hayd",
    route: "/hayd" as Href,
    quizPath: "/hayd/quiz" as Href,
    i18nNamespace: "hayd",
    ensure: noopEnsure,
    isReady: alwaysReady,
    collect: () => [], // filled via i18n in build-bank
  },
  {
    id: "sick",
    route: "/sick" as Href,
    quizPath: "/sick/quiz" as Href,
    i18nNamespace: "sick",
    ensure: noopEnsure,
    isReady: alwaysReady,
    collect: () => [],
  },
  {
    id: "prophets",
    route: "/prophets" as Href,
    quizPath: "/prophets/quiz" as Href,
    i18nNamespace: "prophets",
    ensure: ensureProphetsContent,
    isReady: isProphetsContentReady,
    collect: () => [
      ...mcqsFromTopics("prophets", getProphetsTopics(), "flashCards.category.prophets"),
      ...mcqsFromNamedSummaries("prophets", getProphetsTimeline(), "flashCards.category.prophets"),
    ],
  },
  {
    id: "aqeedah",
    route: "/aqeedah" as Href,
    quizPath: "/aqeedah/quiz" as Href,
    i18nNamespace: "aqeedah",
    ensure: ensureAqeedahContent,
    isReady: isAqeedahContentReady,
    collect: () => [
      ...mcqsFromTopics("aqeedah", getAqeedahTopics(), "flashCards.category.aqeedah"),
      ...mcqsFromGlossary(
        "aqeedah",
        getAqeedahGlossary().map((g) => ({
          id: g.id,
          term: g.term,
          definition: g.definition,
        })),
        "flashCards.category.aqeedah",
      ),
    ],
  },
  {
    id: "learnDua",
    route: "/learn-dua" as Href,
    quizPath: "/learn-dua/quiz" as Href,
    i18nNamespace: "learnDua",
    ensure: ensureLearnDuaContent,
    isReady: isLearnDuaContentReady,
    collect: () => [
      ...mcqsFromTopics("learnDua", getLearnDuaTopics(), "flashCards.category.learnDua"),
      ...mcqsFromDuaOccasions(getLearnDuaOccasions()),
    ],
  },
  {
    id: "travel",
    route: "/travel" as Href,
    quizPath: "/travel/quiz" as Href,
    i18nNamespace: "travel",
    ensure: noopEnsure,
    isReady: alwaysReady,
    collect: () => mcqsFromTravelRakats(TRAVEL_RAKATS),
  },
  {
    id: "hajj",
    route: "/hajj" as Href,
    quizPath: "/hajj/quiz" as Href,
    i18nNamespace: "hajj",
    ensure: ensureHajjGuideContent,
    isReady: isHajjGuideContentReady,
    collect: () => mcqsFromHajj(getHajjGuideTopics()),
  },
  {
    id: "seerah",
    route: "/seerah" as Href,
    quizPath: "/seerah/quiz" as Href,
    i18nNamespace: "seerah",
    ensure: ensureSeerahContent,
    isReady: isSeerahContentReady,
    collect: () => [
      ...mcqsFromNamedSummaries(
        "seerah",
        getSeerahEvents().map((e) => ({ id: e.id, title: e.title, body: e.body })),
        "flashCards.category.seerah",
      ),
      ...mcqsFromDatedEvents("seerah", getSeerahEvents(), "flashCards.category.seerah"),
      ...mcqsFromEventLocations("seerah", getSeerahEvents(), "flashCards.category.seerah"),
    ],
  },
  {
    id: "events",
    route: "/events" as Href,
    quizPath: "/events/quiz" as Href,
    i18nNamespace: "events",
    ensure: noopEnsure,
    isReady: alwaysReady,
    collect: () => [], // filled via i18n in build-bank
  },
  {
    id: "sahaba",
    route: "/sahaba" as Href,
    quizPath: "/sahaba/quiz" as Href,
    i18nNamespace: "sahaba",
    ensure: ensureSahabaContent,
    isReady: isSahabaContentReady,
    collect: () => [
      ...mcqsFromProfiles(
        "sahaba",
        getSahabaProfiles().map((p) => ({ id: p.id, name: p.name, summary: p.summary })),
        "flashCards.category.sahaba",
      ),
      ...mcqsFromSahabaDetails(getSahabaProfiles()),
    ],
  },
  {
    id: "history",
    route: "/history" as Href,
    quizPath: "/history/quiz" as Href,
    i18nNamespace: "history",
    ensure: ensureIslamicHistoryContent,
    isReady: isIslamicHistoryContentReady,
    collect: () => [
      ...mcqsFromNamedSummaries(
        "history",
        getIslamicHistoryEvents().map((e) => ({ id: e.id, title: e.title, body: e.body })),
        "flashCards.category.history",
      ),
      ...mcqsFromDatedEvents("history", getIslamicHistoryEvents(), "flashCards.category.history"),
      ...mcqsFromEventLocations(
        "history",
        getIslamicHistoryEvents(),
        "flashCards.category.history",
      ),
    ],
  },
  {
    id: "laylatAlQadr",
    route: "/laylat-al-qadr" as Href,
    quizPath: "/laylat-al-qadr/quiz" as Href,
    i18nNamespace: "laylatAlQadr",
    ensure: ensureLaylatAlQadrContent,
    isReady: alwaysReady,
    collect: () =>
      mcqsFromTopics("laylatAlQadr", getLaylatAlQadrTopics(), "flashCards.category.laylatAlQadr"),
  },
  {
    id: "eid",
    route: "/eid" as Href,
    quizPath: "/eid/quiz" as Href,
    i18nNamespace: "eid",
    ensure: ensureEidGuideContent,
    isReady: alwaysReady,
    collect: () => mcqsFromTopics("eid", getEidGuideTopics(), "flashCards.category.eid"),
  },
  {
    id: "whiteDays",
    route: "/white-days" as Href,
    quizPath: "/white-days/quiz" as Href,
    i18nNamespace: "whiteDays",
    ensure: ensureWhiteDaysGuideContent,
    isReady: alwaysReady,
    collect: () =>
      mcqsFromTopics("whiteDays", getWhiteDaysGuideTopics(), "flashCards.category.whiteDays"),
  },
  {
    id: "ruqyah",
    route: "/ruqyah" as Href,
    quizPath: "/ruqyah/quiz" as Href,
    i18nNamespace: "ruqyah",
    ensure: ensureRuqyahContent,
    isReady: alwaysReady,
    collect: () => mcqsFromTopics("ruqyah", getRuqyahTopics(), "flashCards.category.ruqyah"),
  },
  {
    id: "newMuslim",
    route: "/new-muslim" as Href,
    quizPath: "/new-muslim/quiz" as Href,
    i18nNamespace: "newMuslim",
    ensure: ensureNewMuslimContent,
    isReady: alwaysReady,
    collect: () =>
      mcqsFromTopics("newMuslim", getNewMuslimTopics(), "flashCards.category.newMuslim"),
  },
  {
    id: "janazah",
    route: "/janazah" as Href,
    quizPath: "/janazah/quiz" as Href,
    i18nNamespace: "janazah",
    ensure: ensureJanazahGuideContent,
    isReady: alwaysReady,
    collect: () =>
      mcqsFromTopics("janazah", getJanazahGuideTopics(), "flashCards.category.janazah"),
  },
  {
    id: "fidyah",
    route: "/fidyah" as Href,
    quizPath: "/fidyah/quiz" as Href,
    i18nNamespace: "fidyah",
    ensure: ensureFidyahGuideContent,
    isReady: alwaysReady,
    collect: () => mcqsFromTopics("fidyah", getFidyahGuideTopics(), "flashCards.category.fidyah"),
  },
  {
    id: "friday",
    route: "/friday" as Href,
    quizPath: "/friday/quiz" as Href,
    i18nNamespace: "friday",
    ensure: ensureFridayGuideContent,
    isReady: alwaysReady,
    collect: () => mcqsFromTopics("friday", getFridayGuideTopics(), "flashCards.category.friday"),
  },
  {
    id: "finance",
    route: "/finance" as Href,
    quizPath: "/finance/quiz" as Href,
    i18nNamespace: "finance",
    ensure: ensureIslamicFinanceContent,
    isReady: alwaysReady,
    collect: () =>
      mcqsFromTopics("finance", getIslamicFinanceTopics(), "flashCards.category.finance"),
  },
];

export function getLearnSectionDef(id: LearnQuizSectionId): LearnSectionDef | undefined {
  return LEARN_QUIZ_SECTIONS.find((section) => section.id === id);
}
