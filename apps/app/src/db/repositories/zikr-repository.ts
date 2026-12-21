import type { AfterSalahPrayer, ZikrProgress } from "@munib-tracker/shared/types";

import { createId } from "../id";
import { DB_KEYS, zikrProgressKey } from "../keys";
import { MonthShardedCollection } from "../month-shards";

/** One storage row per month (`db/month-shards.ts`): a tap reads and writes only its month. */
const collection = new MonthShardedCollection<ZikrProgress>(DB_KEYS.zikrProgress);

function build(
  zikrId: string,
  date: string,
  count: number,
  target: number,
  prayerId?: AfterSalahPrayer,
): ZikrProgress {
  return {
    id: createId("zikr"),
    zikrId,
    date,
    count,
    target,
    completed: target > 0 && count >= target,
    ...(prayerId ? { prayerId } : {}),
  };
}

export const ZikrRepository = {
  /** Every entry (all months). Prefer {@link getRange} / {@link getByDate} for a bounded view. */
  async getAll(): Promise<ZikrProgress[]> {
    return collection.getAll();
  },

  /** Entries dated `from`…`to` (inclusive), loading only those months. */
  async getRange(from: string, to: string): Promise<ZikrProgress[]> {
    return collection.getRange(from, to);
  },

  async getByDate(date: string): Promise<ZikrProgress[]> {
    return collection.getByDate(date);
  },

  async getProgress(
    zikrId: string,
    date: string,
    prayerId?: AfterSalahPrayer,
  ): Promise<ZikrProgress | undefined> {
    return collection.get(zikrProgressKey(zikrId, date, prayerId), date);
  },

  async setCount(
    zikrId: string,
    date: string,
    count: number,
    target: number,
    prayerId?: AfterSalahPrayer,
  ): Promise<ZikrProgress> {
    const key = zikrProgressKey(zikrId, date, prayerId);
    let result!: ZikrProgress;
    await collection.mutate(date, (map) => {
      const existing = map[key];
      const safeCount = Math.max(0, count);
      const entry: ZikrProgress = {
        ...(existing ?? build(zikrId, date, 0, target, prayerId)),
        count: safeCount,
        target,
        completed: target > 0 && safeCount >= target,
        updatedAt: new Date().toISOString(),
      };
      map[key] = entry;
      result = entry;
    });
    return result;
  },

  /** Writes several counts for one day in a single storage mutation ("Mark all done"). */
  async setCounts(
    date: string,
    entries: ReadonlyArray<{
      zikrId: string;
      count: number;
      target: number;
      prayerId?: AfterSalahPrayer;
    }>,
  ): Promise<ZikrProgress[]> {
    const results: ZikrProgress[] = [];
    if (entries.length === 0) return results;
    const updatedAt = new Date().toISOString();
    await collection.mutate(date, (map) => {
      for (const { zikrId, count, target, prayerId } of entries) {
        const key = zikrProgressKey(zikrId, date, prayerId);
        const existing = map[key];
        const safeCount = Math.max(0, count);
        const entry: ZikrProgress = {
          ...(existing ?? build(zikrId, date, 0, target, prayerId)),
          count: safeCount,
          target,
          completed: target > 0 && safeCount >= target,
          updatedAt,
        };
        map[key] = entry;
        results.push(entry);
      }
    });
    return results;
  },

  async increment(
    zikrId: string,
    date: string,
    target: number,
    by = 1,
    prayerId?: AfterSalahPrayer,
  ): Promise<ZikrProgress> {
    const key = zikrProgressKey(zikrId, date, prayerId);
    let result!: ZikrProgress;
    await collection.mutate(date, (map) => {
      const existing = map[key];
      const safeCount = Math.max(0, (existing?.count ?? 0) + by);
      const entry: ZikrProgress = {
        ...(existing ?? build(zikrId, date, 0, target, prayerId)),
        count: safeCount,
        target,
        completed: target > 0 && safeCount >= target,
        updatedAt: new Date().toISOString(),
      };
      map[key] = entry;
      result = entry;
    });
    return result;
  },

  /** Writes a progress entry verbatim (used when applying a server record). */
  async upsertProgress(entry: ZikrProgress): Promise<ZikrProgress> {
    return collection.upsert(zikrProgressKey(entry.zikrId, entry.date, entry.prayerId), entry);
  },

  /** Applies a pulled entry with last-write-wins on `updatedAt` (keeps newer local). */
  async applyRemoteProgress(entry: ZikrProgress): Promise<void> {
    await collection.mutate(entry.date, (map) => {
      const key = zikrProgressKey(entry.zikrId, entry.date, entry.prayerId);
      const existing = map[key];
      if (existing && (existing.updatedAt ?? "") >= (entry.updatedAt ?? "")) return;
      map[key] = entry;
    });
  },

  async clear(): Promise<void> {
    await collection.clear();
  },
};

export type ZikrRepositoryType = typeof ZikrRepository;
