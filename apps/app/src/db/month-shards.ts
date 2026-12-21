import AsyncStorage from "@react-native-async-storage/async-storage";

import { captureAppException } from "@/lib/sentry";

import { isDeviceSealedKey, runSealedIo } from "./device-seal";
import { MONTH_SHARDED_KEYS, monthShardBase, monthShardId, monthShardKey } from "./keys";
import {
  CORRUPT_KEY_SUFFIX,
  listKeyTree,
  readJSON,
  readJSONStrict,
  removeKey,
  removeKeyTree,
  withKeyLock,
  writeJSON,
} from "./store";

/**
 * Month-sharded history collections (`MONTH_SHARDED_KEYS` in `db/keys.ts`:
 * prayer logs, zikr progress). Each calendar month is its own AsyncStorage row,
 * `${base}/YYYY-MM`, holding the `Record<id, entry>` of that month's entries
 * (`${base}/undated` for an entry without a valid `date`).
 *
 * Older builds kept the whole history in one row at `${base}`. That row is split
 * once by {@link ensureMonthShards} (run by the schema migration and again,
 * cheaply, before every access, so nothing ever reads around it):
 *
 * 1. every entry is merged into its month row (an entry already there with a
 *    newer `updatedAt` is kept), month by month under that row's lock;
 * 2. every month row is read back and checked to hold every entry;
 * 3. only then is the old row removed.
 *
 * A run that stops part-way (crash, storage error) leaves the old row in place
 * and the next run repeats it; step 1 is idempotent, so nothing is lost or
 * duplicated. A device-sealed old row (the prayer logs' excused reasons) whose
 * private part can't be opened right now is left for a later run.
 */

/** An entry of a month-sharded collection (only `date` and `updatedAt` are read here). */
interface DatedEntry {
  date?: string;
  updatedAt?: string;
}

type EntryMap<T> = Record<string, T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The date of an entry: its `date`, else the date part of its `${a}::${date}[::${b}]` id. */
function entryDate(id: string, entry: unknown): string | undefined {
  if (isRecord(entry) && typeof entry.date === "string") return entry.date;
  return id.split("::")[1];
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",")}}`;
}

/** True when the stored `existing` entry should be kept over `incoming` (newer or same). */
function keepsExisting(existing: unknown, incoming: unknown): boolean {
  const a = isRecord(existing) && typeof existing.updatedAt === "string" ? existing.updatedAt : "";
  const b = isRecord(incoming) && typeof incoming.updatedAt === "string" ? incoming.updatedAt : "";
  return a >= b;
}

// ── One-time split of the legacy row ────────────────────────────────────────

const inflight = new Map<string, Promise<void>>();
/** Bases whose split failed this session: retried on the next launch, not on every access. */
const failedThisSession = new Set<string>();

/** Removes the legacy row (on its seal queue when sealed, so a queued write can't follow). */
async function removeLegacyRow(baseKey: string): Promise<void> {
  await (isDeviceSealedKey(baseKey)
    ? runSealedIo(baseKey, () => AsyncStorage.removeItem(baseKey))
    : AsyncStorage.removeItem(baseKey));
}

/** Moves a legacy row that isn't a `Record` aside (`__corrupt`), as `readJSON` does for bad JSON. */
async function quarantineLegacyRow(baseKey: string): Promise<void> {
  const raw = await AsyncStorage.getItem(baseKey);
  if (raw != null) await AsyncStorage.setItem(`${baseKey}${CORRUPT_KEY_SUFFIX}`, raw);
  await removeLegacyRow(baseKey);
}

async function splitLegacyRow(baseKey: string): Promise<void> {
  const legacy = await readJSONStrict<unknown>(baseKey, null, { requirePrivateFields: true });
  if (legacy == null) return;
  if (!isRecord(legacy)) {
    await quarantineLegacyRow(baseKey);
    return;
  }

  const byMonth = new Map<string, EntryMap<unknown>>();
  for (const [id, entry] of Object.entries(legacy)) {
    const key = monthShardKey(baseKey, entryDate(id, entry));
    const month = byMonth.get(key) ?? {};
    month[id] = entry;
    byMonth.set(key, month);
  }

  // 1. Merge into the month rows.
  for (const [key, entries] of byMonth) {
    await withKeyLock(key, async () => {
      const shard = await readJSONStrict<EntryMap<unknown>>(
        key,
        {},
        { requirePrivateFields: true },
      );
      let changed = false;
      for (const [id, entry] of Object.entries(entries)) {
        if (id in shard && keepsExisting(shard[id], entry)) continue;
        shard[id] = entry;
        changed = true;
      }
      // Not a local edit: no sync signal (the entries keep their `updatedAt`).
      if (changed) await writeJSON(key, shard, { fromSync: true });
    });
  }

  // 2. Verify every entry landed (or a newer copy was already there).
  for (const [key, entries] of byMonth) {
    const shard = await readJSONStrict<EntryMap<unknown>>(key, {}, { requirePrivateFields: true });
    for (const [id, entry] of Object.entries(entries)) {
      const stored = shard[id];
      const same = stored !== undefined && stableStringify(stored) === stableStringify(entry);
      if (!same && !(stored !== undefined && keepsExisting(stored, entry))) {
        throw new Error(`month-shard-verify-mismatch: ${key}`);
      }
    }
  }

  // 3. Every entry is safe in its month row: drop the old row.
  await removeLegacyRow(baseKey);
}

/**
 * Splits the legacy whole-history row of `baseKey` into month rows when it is
 * still there (see the module doc). Never throws: a failure is reported and
 * left for the next launch, and the collection keeps working on its month rows
 * meanwhile. Concurrent callers share one run.
 */
export function ensureMonthShards(baseKey: string): Promise<void> {
  if (failedThisSession.has(baseKey)) return Promise.resolve();
  const running = inflight.get(baseKey);
  if (running) return running;
  const run = withKeyLock(baseKey, () => splitLegacyRow(baseKey))
    .catch((error: unknown) => {
      failedThisSession.add(baseKey);
      captureAppException(error, {
        tags: { area: "async-storage", key: baseKey, phase: "month-shards" },
      });
    })
    .finally(() => {
      inflight.delete(baseKey);
    });
  inflight.set(baseKey, run);
  return run;
}

/** Schema migration step: split every month-sharded key's legacy row. */
export async function migrateHistoryToMonthShards(): Promise<void> {
  for (const baseKey of MONTH_SHARDED_KEYS) await ensureMonthShards(baseKey);
}

/** Tests: forget this session's failed splits. */
export function __resetMonthShardsForTests(): void {
  failedThisSession.clear();
  inflight.clear();
}

// ── Collection ──────────────────────────────────────────────────────────────

/** The month rows of `baseKey` on disk (sorted, oldest month first). */
export async function listMonthShardKeys(baseKey: string): Promise<string[]> {
  return (await listKeyTree(baseKey)).filter((key) => monthShardBase(key) === baseKey).sort();
}

/** Every entry of a month-sharded collection, as one `Record<id, entry>` (backups). */
export async function readMonthShardedMap<T>(baseKey: string): Promise<EntryMap<T>> {
  await ensureMonthShards(baseKey);
  const keys = await listMonthShardKeys(baseKey);
  const maps = await Promise.all(keys.map((key) => readJSON<EntryMap<T>>(key, {})));
  return Object.assign({}, ...maps) as EntryMap<T>;
}

/**
 * Replaces a month-sharded collection with `map` (a backup restore — the same
 * whole-history `Record` older builds stored, so old backups restore as is).
 */
export async function replaceMonthShardedMap(
  baseKey: string,
  map: Readonly<EntryMap<unknown>> | null | undefined,
): Promise<void> {
  await removeKeyTree(baseKey);
  if (!isRecord(map)) return;
  const byMonth = new Map<string, EntryMap<unknown>>();
  for (const [id, entry] of Object.entries(map)) {
    const key = monthShardKey(baseKey, entryDate(id, entry));
    const month = byMonth.get(key) ?? {};
    month[id] = entry;
    byMonth.set(key, month);
  }
  for (const [key, entries] of byMonth) {
    await withKeyLock(key, () => writeJSON(key, entries));
  }
}

/** Calendar months `from`…`to` (`YYYY-MM`), or undefined when there are more than `limit`. */
function monthsBetween(from: string, to: string, limit: number): string[] | undefined {
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  const endYear = Number(to.slice(0, 4));
  const endMonth = Number(to.slice(5, 7));
  if (![year, month, endYear, endMonth].every(Number.isFinite)) return undefined;
  const months: string[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    if (months.length >= limit) return undefined;
    months.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * A `Record<id, entry>` collection stored one month per row (see the module
 * doc). Reads load only the months they need; every write is a
 * read-modify-write of one month under that row's lock.
 */
export class MonthShardedCollection<T extends DatedEntry> {
  constructor(readonly baseKey: string) {}

  private ready(): Promise<void> {
    return ensureMonthShards(this.baseKey);
  }

  /** The row holding entries dated `date`. */
  shardKey(date: string | undefined): string {
    return monthShardKey(this.baseKey, date);
  }

  /** Every entry (all months). */
  async getAll(): Promise<T[]> {
    return Object.values(await readMonthShardedMap<T>(this.baseKey));
  }

  /** The whole month of `date`, keyed by id. */
  async getMonth(date: string): Promise<EntryMap<T>> {
    await this.ready();
    return readJSON<EntryMap<T>>(this.shardKey(date), {});
  }

  /** Entries dated exactly `date`. */
  async getByDate(date: string): Promise<T[]> {
    return Object.values(await this.getMonth(date)).filter((entry) => entry.date === date);
  }

  /** Entries dated `from`…`to` (inclusive `YYYY-MM-DD`), loading only those months. */
  async getRange(from: string, to: string): Promise<T[]> {
    if (from > to) return [];
    await this.ready();
    const months = monthsBetween(from, to, 36);
    const keys = months
      ? months.map((month) => `${this.baseKey}/${month}`)
      : (await listMonthShardKeys(this.baseKey)).filter((key) => {
          const month = key.slice(this.baseKey.length + 1);
          return month >= monthShardId(from) && month <= monthShardId(to);
        });
    const maps = await Promise.all(keys.map((key) => readJSON<EntryMap<T>>(key, {})));
    const out: T[] = [];
    for (const map of maps) {
      for (const entry of Object.values(map)) {
        if (typeof entry.date === "string" && entry.date >= from && entry.date <= to) {
          out.push(entry);
        }
      }
    }
    return out;
  }

  async get(id: string, date: string): Promise<T | undefined> {
    return (await this.getMonth(date))[id];
  }

  /**
   * Atomically applies `mutate` to the month of `date` under its row lock (a
   * read that fails throws instead of being written back as empty).
   */
  async mutate(date: string | undefined, mutate: (map: EntryMap<T>) => void): Promise<void> {
    await this.ready();
    const key = this.shardKey(date);
    await withKeyLock(key, async () => {
      const map = await readJSONStrict<EntryMap<T>>(key, {});
      const hadEntries = Object.keys(map).length > 0;
      mutate(map);
      if (Object.keys(map).length > 0) await writeJSON(key, map);
      else if (hadEntries) await removeKey(key);
    });
  }

  /** {@link mutate} for each month holding one of `dates`. */
  async mutateDates(dates: Iterable<string>, mutate: (map: EntryMap<T>) => void): Promise<void> {
    const months = new Map<string, string>();
    for (const date of dates) months.set(this.shardKey(date), date);
    for (const date of months.values()) await this.mutate(date, mutate);
  }

  async upsert(id: string, value: T): Promise<T> {
    await this.mutate(value.date, (map) => {
      map[id] = value;
    });
    return value;
  }

  async remove(id: string, date: string): Promise<void> {
    await this.mutate(date, (map) => {
      delete map[id];
    });
  }

  /** Removes every month row (and any legacy row). */
  async clear(): Promise<void> {
    await removeKeyTree(this.baseKey);
  }
}
