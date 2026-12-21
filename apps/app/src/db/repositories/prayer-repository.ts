import type {
  ExcusedReason,
  ObligatoryPrayer,
  PrayerCombineMode,
  PrayerId,
  PrayerLog,
  PrayerStatus,
  RawatibId,
} from "@munib-tracker/shared/types";

import { createId } from "../id";
import { DB_KEYS, prayerLogKey } from "../keys";
import { MonthShardedCollection } from "../month-shards";
import { TombstoneRepository } from "./tombstone-repository";

/** One storage row per month (`db/month-shards.ts`): a tap reads and writes only its month. */
const collection = new MonthShardedCollection<PrayerLog>(DB_KEYS.prayerLogs);

/**
 * Next version of a log: every field of the existing log is carried over
 * (`rakahs`, `late`, `combinedWith`, `combineMode`, flags, and any field added
 * later) and only `changes` are replaced — a partial update can never drop a
 * field it doesn't know about.
 */
function nextLog(
  existing: PrayerLog | undefined,
  prayerId: PrayerId,
  date: string,
  changes: Partial<PrayerLog>,
): PrayerLog {
  return {
    status: "pending",
    ...existing,
    id: existing?.id ?? createId("prayer"),
    prayerId,
    date,
    ...changes,
    updatedAt: new Date().toISOString(),
    source: "manual",
  };
}

export const PrayerRepository = {
  /** Every log (all months). Prefer {@link getRange} / {@link getByDate} for a bounded view. */
  async getAll(): Promise<PrayerLog[]> {
    return collection.getAll();
  },

  /** Logs dated `from`…`to` (inclusive), loading only those months. */
  async getRange(from: string, to: string): Promise<PrayerLog[]> {
    return collection.getRange(from, to);
  },

  async getByDate(date: string): Promise<PrayerLog[]> {
    return collection.getByDate(date);
  },

  async getLog(prayerId: PrayerId, date: string): Promise<PrayerLog | undefined> {
    return collection.get(prayerLogKey(prayerId, date), date);
  },

  async setStatus(
    prayerId: PrayerId,
    date: string,
    status: PrayerStatus,
    patch?: { notes?: string; qazaDebtAdded?: boolean; autoQaza?: boolean },
  ): Promise<PrayerLog> {
    let result!: PrayerLog;
    await collection.mutate(date, (map) => {
      const key = prayerLogKey(prayerId, date);
      const existing = map[key];
      const log = nextLog(existing, prayerId, date, {
        status,
        notes: patch?.notes ?? existing?.notes,
        qazaDebtAdded:
          patch?.qazaDebtAdded !== undefined ? patch.qazaDebtAdded : existing?.qazaDebtAdded,
        // Only the auto-qaza pass sets it; any other status write clears it.
        autoQaza: patch?.autoQaza === true ? true : undefined,
      });
      map[key] = log;
      result = log;
    });
    return result;
  },

  async setNotes(prayerId: PrayerId, date: string, notes: string): Promise<PrayerLog> {
    let result!: PrayerLog;
    await collection.mutate(date, (map) => {
      const key = prayerLogKey(prayerId, date);
      const existing = map[key];
      const log = nextLog(existing, prayerId, date, { notes });
      map[key] = log;
      result = log;
    });
    return result;
  },

  /**
   * Sets the optional flags (jama' / jam' combined / excused) on a prayer without changing its
   * status, creating a pending log if none exists yet. Used by the congregation
   * toggle and the "mark day excused" action.
   */
  async setFlags(
    prayerId: PrayerId,
    date: string,
    patch: {
      isJama?: boolean;
      isExcused?: boolean;
      excusedReason?: PrayerLog["excusedReason"];
      /** `null` clears the jam' flag; `undefined` keeps it. */
      combined?: { with: ObligatoryPrayer; mode: PrayerCombineMode } | null;
      /** NF-3.11 "prayed at the masjid": `null` clears it (and the masjid ref); `undefined` keeps it. */
      masjid?: { masjidId?: string } | null;
    },
  ): Promise<PrayerLog> {
    let result!: PrayerLog;
    await collection.mutate(date, (map) => {
      const key = prayerLogKey(prayerId, date);
      const existing = map[key];
      const log = nextLog(existing, prayerId, date, {
        isJama: patch.isJama ?? existing?.isJama,
        combinedWith:
          patch.combined === undefined
            ? existing?.combinedWith
            : (patch.combined?.with ?? undefined),
        combineMode:
          patch.combined === undefined
            ? existing?.combineMode
            : (patch.combined?.mode ?? undefined),
        atMasjid: patch.masjid === undefined ? existing?.atMasjid : patch.masjid ? true : undefined,
        masjidId:
          patch.masjid === undefined ? existing?.masjidId : (patch.masjid?.masjidId ?? undefined),
        isExcused: patch.isExcused ?? existing?.isExcused,
        excusedReason:
          patch.isExcused === false ? undefined : (patch.excusedReason ?? existing?.excusedReason),
      });
      map[key] = log;
      result = log;
    });
    return result;
  },

  /**
   * Logs or clears a sunnah rawatib row (NF-3.1). Only `completed` / `pending`
   * are written; `rakahs` / `late` are kept on clear so a re-tap restores them.
   * Rawatib never carry qaza or excused flags.
   */
  async setRawatib(
    prayerId: RawatibId,
    date: string,
    completed: boolean,
    patch: { rakahs?: number; late?: boolean } = {},
  ): Promise<PrayerLog> {
    let result!: PrayerLog;
    await collection.mutate(date, (map) => {
      const key = prayerLogKey(prayerId, date);
      const existing = map[key];
      const log = nextLog(existing, prayerId, date, {
        status: completed ? "completed" : "pending",
        rakahs: patch.rakahs ?? existing?.rakahs,
        late: completed ? (patch.late ?? existing?.late) : existing?.late,
      });
      map[key] = log;
      result = log;
    });
    return result;
  },

  /** Writes a log verbatim (used when applying a record pulled from the server). */
  async upsertLog(log: PrayerLog): Promise<PrayerLog> {
    return collection.upsert(prayerLogKey(log.prayerId, log.date), log);
  },

  /**
   * Applies a pulled log with last-write-wins on `updatedAt`: the local copy is
   * kept when it is newer or equal, so an offline edit is never clobbered by a
   * staler server version. Read + compare + write run atomically under the
   * collection's per-key lock.
   */
  async applyRemoteLog(log: PrayerLog): Promise<void> {
    await collection.mutate(log.date, (map) => {
      const key = prayerLogKey(log.prayerId, log.date);
      const existing = map[key];
      if (existing && existing.updatedAt >= log.updatedAt) return;
      // D46: synced logs carry `isExcused` but not the reason (it travels in the
      // vault). Keep this device's reason for a day that is still excused.
      map[key] =
        log.isExcused && !log.excusedReason && existing?.isExcused && existing.excusedReason
          ? { ...log, excusedReason: existing.excusedReason }
          : log;
    });
  },

  /**
   * D46: applies per-day excused reasons that arrived through the vault onto
   * this day's excused logs, without touching `updatedAt` (the reason never
   * syncs in plaintext, so no push is due). Returns how many logs changed.
   */
  async setExcusedReasonsLocal(reasons: Record<string, ExcusedReason>): Promise<number> {
    let changed = 0;
    // Only the months of the given days are read.
    await collection.mutateDates(Object.keys(reasons), (map) => {
      for (const [key, log] of Object.entries(map)) {
        const reason = reasons[log.date];
        if (!reason || !log.isExcused || log.excusedReason === reason) continue;
        map[key] = { ...log, excusedReason: reason };
        changed += 1;
      }
    });
    return changed;
  },

  /**
   * Removes a log. Records a tombstone by default so the deletion propagates on
   * the next sync push; pass `{ tombstone: false }` when applying a deletion that
   * was itself pulled from the server (no need to echo it back).
   */
  async remove(prayerId: PrayerId, date: string, opts?: { tombstone?: boolean }): Promise<void> {
    const key = prayerLogKey(prayerId, date);
    await collection.remove(key, date);
    if (opts?.tombstone !== false) {
      await TombstoneRepository.record("prayer_logs", key, new Date().toISOString());
    }
  },

  async clear(): Promise<void> {
    await collection.clear();
  },
};

export type PrayerRepositoryType = typeof PrayerRepository;
