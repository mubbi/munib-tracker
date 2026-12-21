import { evaluateRecitationMilestones } from "@munib-tracker/shared/achievements";
import { OBLIGATORY_PRAYERS, WITR_PRAYER } from "@munib-tracker/shared/constants";
import type {
  PrayerLog,
  QazaCounter,
  QazaDailyProgress,
  QazaRozaCounter,
  ZikrProgress,
} from "@munib-tracker/shared/types";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";

import {
  HadithRepository,
  PrayerRepository,
  QazaRepository,
  QuranRepository,
  ZikrRepository,
} from "@/db";
import type { QuranReadingProgress } from "@/db/repositories/quran-repository";
import { useAdhkarClock } from "@/hooks/use-adhkar-clock";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { useToday } from "@/hooks/use-today";
import {
  adhkarSetHistory,
  adhkarSetsForDay,
  trackedAdhkarScopes,
  zikrCountsByDate,
} from "@/lib/adhkar-history";
import { masjidPrayerStats } from "@/lib/masjid/masjid-stats";
import { getSurahMeta } from "@/lib/quran-meta";
import {
  averageLevel,
  buildStatisticsInsights,
  countSunnahAndJama,
  dailyPoints,
  indexPrayerDays,
  monthlyPoints,
  periodRange,
  projectQazaFinish,
  type StatsPeriod,
  salahBreakdown,
  salahExtremes,
  strongestWeekday,
  summarizePeriod,
  summarizeQuranReading,
  sumQazaMadeUp,
} from "@/lib/statistics";
import { practiceTotals, withLifetimeTotals } from "@/lib/statistics-practice";
import { ZIKR_CORPUS } from "@/lib/zikr";
import { useEnsureFastingLoaded, useFastingDays } from "@/stores/fasting-store";
import { useEnsurePracticeLoaded, usePracticeHistory } from "@/stores/quran-practice-store";
import { useAchievementStats, useQazaSchedule, useTrackerActions } from "@/stores/tracker-store";
import {
  useAdhkarDayResults,
  useEnsureZikrListsLoaded,
  useZikrListsRead,
} from "@/stores/zikr-lists-store";

/** Everything the Statistics screen reads from storage on focus. */
export type StatisticsRecords = {
  logs: PrayerLog[];
  zikr: ZikrProgress[];
  counters: QazaCounter[];
  roza: QazaRozaCounter;
  qazaDaily: Record<string, QazaDailyProgress>;
  quranProgress: QuranReadingProgress;
  quranBookmarks: number;
  hadithBookmarks: number;
};

const EMPTY_LOGS: PrayerLog[] = [];
const EMPTY_ZIKR: ZikrProgress[] = [];
const EMPTY_COUNTERS: QazaCounter[] = [];
const EMPTY_QAZA_DAILY: Record<string, QazaDailyProgress> = {};
const EMPTY_QURAN_PROGRESS: QuranReadingProgress = {};
const NO_ROZA: QazaRozaCounter = { remaining: 0, completed: 0 };

/**
 * Loads the Statistics records on every focus (after refreshing the tracker
 * store, whose streak / achievement slices the screen also shows). A rejected
 * repository never leaves the skeleton up forever (B-76): `loadFailed` is set
 * and `retry` reloads. A load that resolves after the screen blurred, or after
 * a newer load started, is dropped.
 */
function useStatisticsRecords(): {
  records: StatisticsRecords | null;
  loadFailed: boolean;
  retry: () => void;
} {
  const { refresh } = useTrackerActions();
  const [records, setRecords] = useState<StatisticsRecords | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);

  const load = useCallback(() => {
    latestLoad.current += 1;
    const loadId = latestLoad.current;
    setLoadFailed(false);
    void Promise.all([
      refresh(),
      PrayerRepository.getAll(),
      ZikrRepository.getAll(),
      QazaRepository.getCounters(),
      QazaRepository.getRoza(),
      QazaRepository.getAllDailyProgress(),
      QuranRepository.getReadingProgress(),
      QuranRepository.getBookmarks(),
      HadithRepository.getBookmarks(),
    ]).then(
      ([
        _,
        logs,
        zikr,
        counters,
        roza,
        qazaDaily,
        quranProgress,
        quranBookmarks,
        hadithBookmarks,
      ]) => {
        if (latestLoad.current !== loadId) return;
        setRecords({
          logs,
          zikr,
          counters,
          roza,
          qazaDaily,
          quranProgress,
          quranBookmarks: quranBookmarks.length,
          hadithBookmarks: hadithBookmarks.length,
        });
      },
      () => {
        if (latestLoad.current === loadId) setLoadFailed(true);
      },
    );
  }, [refresh]);

  useFocusEffect(
    useCallback(() => {
      load();
      return () => {
        // Blur: ignore whatever the in-flight load returns.
        latestLoad.current += 1;
      };
    }, [load]),
  );

  return { records, loadFailed, retry: load };
}

/**
 * The Statistics screen's data: the stored records (see
 * {@link useStatisticsRecords}) aggregated for `period` with the pure helpers
 * in `lib/statistics.ts`. Presentation (labels, colours, `t()`) stays in the
 * cards under `components/statistics/`.
 */
export function useStatisticsData(period: StatsPeriod) {
  const { records, loadFailed, retry } = useStatisticsRecords();
  const qazaSchedule = useQazaSchedule();
  useEnsureFastingLoaded();
  const fastingDays = useFastingDays();
  const { date: adhkarDate } = useAdhkarClock();
  const achievementStats = useAchievementStats();
  // The corpus maps stored zikr ids to their set — the adhkar aggregates take
  // `corpusReady` as an input, so a cold open recomputes once it lands.
  const corpus = useContentCorpus(ZIKR_CORPUS);
  useEnsureZikrListsLoaded();
  const corpusReady = corpus.ready;

  // Rolls over at midnight (a bare `getLocalDateString()` would freeze at mount).
  const today = useToday();
  const logs = records?.logs ?? EMPTY_LOGS;
  const zikr = records?.zikr ?? EMPTY_ZIKR;
  const index = useMemo(() => indexPrayerDays(logs), [logs]);
  const range = useMemo(() => periodRange(period, today), [period, today]);
  const points = useMemo(
    () => dailyPoints(index, range.from, range.to, today),
    [index, range, today],
  );
  const previousAverage = useMemo(
    () => averageLevel(dailyPoints(index, range.previousFrom, range.previousTo, today)),
    [index, range, today],
  );
  const periodSummary = useMemo(() => summarizePeriod(index, points), [index, points]);
  const months = useMemo(
    () => (period === "year" ? monthlyPoints(index, today) : null),
    [period, index, today],
  );

  const fardRows = useMemo(
    () => salahBreakdown(index, points, OBLIGATORY_PRAYERS),
    [index, points],
  );
  const witrRow = useMemo(() => salahBreakdown(index, points, [WITR_PRAYER])[0], [index, points]);
  // Witr joins the per-salah list once the period has any Witr log.
  const rateRows =
    witrRow &&
    witrRow.days > 0 &&
    witrRow.completed + witrRow.delayed + witrRow.missed + witrRow.qaza > 0
      ? [...fardRows, witrRow]
      : fardRows;
  const extremes = useMemo(() => salahExtremes(fardRows), [fardRows]);
  const bestWeekday = useMemo(
    () => (period === "week" ? null : strongestWeekday(points)),
    [period, points],
  );
  const insights = useMemo(
    () => buildStatisticsInsights({ extremes, bestWeekday, periodSummary }),
    [extremes, bestWeekday, periodSummary],
  );
  const sunnah = useMemo(() => countSunnahAndJama(logs, range), [logs, range]);

  const zikrInPeriod = useMemo(
    () => zikr.filter((z) => z.completed && z.date >= range.from && z.date <= range.to).length,
    [zikr, range],
  );
  // Past days read as they were (frozen results); today and days from before
  // results were kept follow the user's current lists — re-read when they change.
  const readLists = useZikrListsRead();
  const frozenDays = useAdhkarDayResults();
  const adhkarHistory = useMemo(
    () =>
      corpusReady
        ? readLists(() =>
            adhkarSetHistory(zikr, range.from, range.to, frozenDays, adhkarDate).filter(
              // An own list earns a row once it was recited in the period.
              (row) => !row.scope.listId || row.doneDays > 0 || row.partialDays > 0,
            ),
          )
        : [],
    [corpusReady, readLists, zikr, range, frozenDays, adhkarDate],
  );
  const hasAdhkarHistory = adhkarHistory.some((row) => row.doneDays > 0 || row.partialDays > 0);
  // Today's sets on the adhkar day (Fajr → Fajr), the day sessions log under.
  const todaySets = useMemo(() => {
    if (!corpusReady) return null;
    const counts = zikrCountsByDate(zikr).get(adhkarDate) ?? {};
    // Every daily set, plus each own list that has something to recite.
    const sets = readLists(() => adhkarSetsForDay(counts, trackedAdhkarScopes())).filter(
      (set) => !set.scope.listId || set.total > 0,
    );
    return { done: sets.filter((set) => set.done).length, total: sets.length };
  }, [corpusReady, readLists, zikr, adhkarDate]);

  const counters = records?.counters ?? EMPTY_COUNTERS;
  const roza = records?.roza ?? NO_ROZA;
  const qazaDaily = records?.qazaDaily ?? EMPTY_QAZA_DAILY;
  const qazaRemaining = counters.reduce((sum, c) => sum + c.remaining, 0);
  const qazaCompleted = counters.reduce((sum, c) => sum + c.completed, 0);
  const qazaTotal = qazaRemaining + qazaCompleted;
  const qazaInPeriod = useMemo(
    () => sumQazaMadeUp(qazaDaily, range.from, range.to),
    [qazaDaily, range],
  );
  const projection = useMemo(
    () => projectQazaFinish(qazaRemaining, qazaDaily, qazaSchedule, today),
    [qazaRemaining, qazaDaily, qazaSchedule, today],
  );
  const rozaTotal = roza.remaining + roza.completed;
  const ramadanFasts = useMemo(
    () => Object.values(fastingDays).filter((status) => status === "fasted").length,
    [fastingDays],
  );
  const perPrayerQaza = counters.filter((c) => c.remaining > 0 || c.completed > 0);
  const hasDebt = qazaTotal > 0 || rozaTotal > 0 || ramadanFasts > 0;

  const quranProgress = records?.quranProgress ?? EMPTY_QURAN_PROGRESS;
  const reading = useMemo(
    () => summarizeQuranReading(quranProgress, getSurahMeta()),
    [quranProgress],
  );
  // D68: Qur'an practice — minutes and ayahs recited, personal milestones only.
  useEnsurePracticeLoaded();
  const practiceHistory = usePracticeHistory();
  // D71: counts never drop below the lifetime Recitation totals (the history keeps 30 rows).
  const recitationLifetime = achievementStats.recitation;
  const practice = useMemo(
    () => withLifetimeTotals(practiceTotals(practiceHistory), recitationLifetime),
    [practiceHistory, recitationLifetime],
  );
  const recitationBadges = useMemo(
    () => evaluateRecitationMilestones(practice).filter((m) => m.unlocked),
    [practice],
  );
  const quranBookmarks = records?.quranBookmarks ?? 0;
  const hadithBookmarks = records?.hadithBookmarks ?? 0;
  const hasReadingData = reading.surahsStarted > 0 || quranBookmarks > 0 || hadithBookmarks > 0;

  // NF-3.11: Salah logged at the masjid (the period up to today).
  const masjidStats = useMemo(
    () => masjidPrayerStats(logs, range.from, [range.to, today].sort()[0] ?? today),
    [logs, range, today],
  );

  const loaded = records != null;
  const isEmpty =
    loaded &&
    logs.length === 0 &&
    zikr.length === 0 &&
    qazaTotal === 0 &&
    !hasReadingData &&
    practice.sessions === 0;

  const average = periodSummary.average;
  const delta =
    average != null && previousAverage != null
      ? Math.round((average - previousAverage) * 100)
      : null;

  return {
    loaded,
    loadFailed,
    retry,
    isEmpty,
    today,
    logs,
    index,
    range,
    /** One point per day of the period (the chart's bars, except in the year view). */
    points,
    /** Year view: one point per month; `null` otherwise. */
    months,
    periodSummary,
    average,
    /** On-time average vs the previous period, in whole percentage points. */
    delta,
    rateRows,
    insights,
    sunnah,
    zikrInPeriod,
    zikrAllTime: achievementStats.zikrCompleted,
    adhkar: {
      history: adhkarHistory,
      hasHistory: hasAdhkarHistory,
      todaySets,
      corpusFailed: corpus.failed,
      corpusError: corpus.error,
      retryCorpus: corpus.retry,
    },
    masjidStats,
    qaza: {
      remaining: qazaRemaining,
      completed: qazaCompleted,
      total: qazaTotal,
      inPeriod: qazaInPeriod,
      /** Made up per elapsed day of the period. */
      perDay: qazaInPeriod / Math.max(1, points.length),
      projection,
      perPrayer: perPrayerQaza,
    },
    fasting: { roza, rozaTotal, ramadanFasts },
    hasDebt,
    reading,
    quranBookmarks,
    hadithBookmarks,
    hasReadingData,
    practice,
    recitationBadges,
  };
}

export type StatisticsData = ReturnType<typeof useStatisticsData>;
