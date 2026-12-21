import { useEffect } from "react";

import { useAdhkarClock } from "@/hooks/use-adhkar-clock";
import { useAdhkarDayCounts } from "@/hooks/use-adhkar-day-counts";
import { adhkarDayResult } from "@/lib/adhkar-history";
import { ZIKR_CORPUS } from "@/lib/zikr";
import {
  ensureZikrListsLoaded,
  useZikrListsVersion,
  zikrListsStore,
} from "@/stores/zikr-lists-store";

/** Counter taps come in bursts: freeze once they settle. */
export const RECORD_DELAY_MS = 1500;

/**
 * Saves the adhkar day's set results while that day is current, so statistics
 * read past days as they were — editing a list later never rewrites them.
 * Never loads the zikr corpus itself: a day with recitations already has it.
 */
export async function recordAdhkarDay(date: string, counts: Record<string, number>): Promise<void> {
  if (!ZIKR_CORPUS.peek()) return;
  await ensureZikrListsLoaded();
  const result = adhkarDayResult(counts);
  const { days, recordDay } = zikrListsStore.getState();
  // Nothing recited and nothing kept yet: no record for an empty day.
  if (!days[date] && !Object.values(result).some((set) => set.started)) return;
  await recordDay(date, result);
}

/** Mounted once (tab layout): records today's results as counts or lists change. */
export function useAdhkarDayRecorder(): void {
  const { date } = useAdhkarClock();
  const { counts, ready } = useAdhkarDayCounts(date);
  const listsVersion = useZikrListsVersion();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `listsVersion` re-records after a list edit
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      recordAdhkarDay(date, counts).catch(() => {
        // Best effort: the next change records the day again.
      });
    }, RECORD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [date, counts, ready, listsVersion]);
}
