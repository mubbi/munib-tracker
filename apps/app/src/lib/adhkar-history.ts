import type { ZikrProgress } from "@munib-tracker/shared/types";
import { addDays } from "@munib-tracker/shared/utils";

import {
  type AdhkarScope,
  AFTER_SALAH_SESSION_PRAYERS,
  customListScope,
  sessionItems,
  sessionProgress,
} from "@/lib/adhkar-session";
import { zikrCountKey } from "@/lib/zikr-count-key";
import { type AdhkarDayResult, getZikrListsSnapshot } from "@/lib/zikr-lists";

/**
 * Every daily adhkar set, in the order of the day: morning, after each salah
 * (Fajr … Isha, Witr), evening, before sleep. Each is tracked per date — and
 * after-salah per salah — so history never mixes one salah's adhkar with another's.
 */
export const DAILY_ADHKAR_SETS: AdhkarScope[] = [
  { categoryId: "morning" },
  ...AFTER_SALAH_SESSION_PRAYERS.map(
    (prayer): AdhkarScope => ({ categoryId: "after_prayer", prayer }),
  ),
  { categoryId: "evening" },
  { categoryId: "before_sleep" },
];

/** Stable id for a set ("morning", "after_prayer:fajr", "list:<id>", …). */
export function adhkarSetKey(scope: AdhkarScope): string {
  if (scope.listId) return `list:${scope.listId}`;
  return scope.prayer ? `${scope.categoryId}:${scope.prayer}` : scope.categoryId;
}

/**
 * The sets statistics track: the daily sets, then the user's own lists (in
 * creation order). Reads the lists snapshot — call under `useZikrListsRead`.
 */
export function trackedAdhkarScopes(): AdhkarScope[] {
  return [
    ...DAILY_ADHKAR_SETS,
    ...getZikrListsSnapshot().lists.map((list) => customListScope(list.id)),
  ];
}

/** A personal list's own title for a list scope (`""` when unnamed). */
function listTitle(scope: AdhkarScope): string | undefined {
  if (!scope.listId) return undefined;
  return getZikrListsSnapshot().lists.find((list) => list.id === scope.listId)?.title ?? "";
}

/** Group stored progress into per-date count maps (keys match the live tracker). */
export function zikrCountsByDate(entries: ZikrProgress[]): Map<string, Record<string, number>> {
  const byDate = new Map<string, Record<string, number>>();
  for (const entry of entries) {
    let counts = byDate.get(entry.date);
    if (!counts) {
      counts = {};
      byDate.set(entry.date, counts);
    }
    counts[zikrCountKey(entry.zikrId, entry.prayerId)] = entry.count;
  }
  return byDate;
}

export type AdhkarSetDay = {
  scope: AdhkarScope;
  completed: number;
  total: number;
  /** Every required zikr of the set met its target that day. */
  done: boolean;
  /** At least one zikr of the set was recited that day. */
  started: boolean;
};

/** Each set's completion for one day's counts (the daily sets unless `scopes` is given). */
export function adhkarSetsForDay(
  counts: Record<string, number>,
  scopes: readonly AdhkarScope[] = DAILY_ADHKAR_SETS,
): AdhkarSetDay[] {
  return scopes.map((scope) => {
    const items = sessionItems(scope);
    const progress = sessionProgress(items, counts, scope);
    const started = items.some((item) => {
      const key = zikrCountKey(
        item.id,
        scope.categoryId === "after_prayer" ? scope.prayer : undefined,
      );
      return (counts[key] ?? 0) > 0;
    });
    return {
      scope,
      completed: progress.completed,
      total: progress.total,
      done: progress.total > 0 && progress.completed >= progress.total,
      started,
    };
  });
}

/**
 * One day's results for every tracked set that has something to recite — what
 * `recordDay` freezes for the current adhkar day.
 */
export function adhkarDayResult(counts: Record<string, number>): AdhkarDayResult {
  const result: AdhkarDayResult = {};
  for (const day of adhkarSetsForDay(counts, trackedAdhkarScopes())) {
    if (day.total === 0 && !day.started) continue;
    result[adhkarSetKey(day.scope)] = {
      completed: day.completed,
      total: day.total,
      started: day.started,
    };
  }
  return result;
}

export type AdhkarSetHistory = {
  scope: AdhkarScope;
  /** A personal list's title (list rows only; `""` when unnamed). */
  title?: string;
  /** Days in the range on which the whole set was completed. */
  doneDays: number;
  /** Days on which it was started but not finished. */
  partialDays: number;
  /** Days in the range. */
  days: number;
};

/**
 * Per-set completion across an inclusive date range (statistics). A day with a
 * frozen result (`frozen`, see `recordDay`) is read as it was; `liveDate` (the
 * current adhkar day) and days from before results were kept are computed from
 * the counts with today's lists.
 */
export function adhkarSetHistory(
  entries: ZikrProgress[],
  from: string,
  to: string,
  frozen: Readonly<Record<string, AdhkarDayResult>> = {},
  liveDate?: string,
): AdhkarSetHistory[] {
  const byDate = zikrCountsByDate(entries);
  const scopes = trackedAdhkarScopes();
  const history: AdhkarSetHistory[] = scopes.map((scope) => {
    const title = listTitle(scope);
    return {
      scope,
      ...(title === undefined ? {} : { title }),
      doneDays: 0,
      partialDays: 0,
      days: 0,
    };
  });
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const stored = date === liveDate ? undefined : frozen[date];
    const counts = stored ? undefined : byDate.get(date);
    const live = counts ? adhkarSetsForDay(counts, scopes) : null;
    history.forEach((row, index) => {
      row.days += 1;
      const day = stored ? stored[adhkarSetKey(row.scope)] : live?.[index];
      if (day && day.total > 0 && day.completed >= day.total) row.doneDays += 1;
      else if (day?.started) row.partialDays += 1;
    });
  }
  return history;
}
