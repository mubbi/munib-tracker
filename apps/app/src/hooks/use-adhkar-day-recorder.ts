import { useEffect } from "react";
import { AppState } from "react-native";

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

/**
 * Mounted once (tab layout): records today's results as counts or lists change.
 * A change still waiting out the delay is recorded at once when the app leaves
 * the foreground — the last tap of the day is often followed by locking the
 * phone, and a day left with an earlier result would stay that way.
 */
export function useAdhkarDayRecorder(): void {
  const { date } = useAdhkarClock();
  const { counts, ready } = useAdhkarDayCounts(date);
  const listsVersion = useZikrListsVersion();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `listsVersion` re-records after a list edit
  useEffect(() => {
    if (!ready) return;
    let pending = true;
    const record = () => {
      if (!pending) return;
      pending = false;
      recordAdhkarDay(date, counts).catch(() => {
        // Best effort: the next change records the day again.
      });
    };
    const timer = setTimeout(record, RECORD_DELAY_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") record();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [date, counts, ready, listsVersion]);
}
