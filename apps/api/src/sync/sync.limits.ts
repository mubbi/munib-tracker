/**
 * Abuse limits for cloud sync (API-SEC-3). Every number is sized from the real
 * entity list and the 2 MB `/sync` body limit (`create-app.ts`) so that a
 * legitimate heavy user never meets one; they only bound what a single linked
 * account can cost.
 *
 * What a real account holds:
 * - 3 per-record entities (`MULTI_RECORD_SYNC_ENTITIES`). The heaviest
 *   realistic pattern is ~10 Salah logs + ~100 zikr rows a day, i.e. ~40,000
 *   rows a year at 0.1-0.3 KB each (~12 MB a year).
 * - ~56 single-record entities (one row each, id = entity). `quran_notes` is
 *   capped at ~1 MB, the 7 vault documents at 256 KB each, the rest are far
 *   smaller. No record can exceed the 2 MB request body.
 */

const KIB = 1024;
const MIB = 1024 * KIB;

/** Entities that store one row per item/day instead of one row per account. */
export const MULTI_RECORD_SYNC_ENTITIES: ReadonlySet<string> = new Set([
  "prayer_logs",
  "zikr_progress",
  "qaza_entries",
]);

/**
 * Per-record cap on the stored JSON (`data`), in bytes.
 * - Per-record entities: real rows are < 1 KB, so 64 KiB is > 60x headroom.
 *   This is the cap that matters: these are the entities where an abuser can
 *   mint unlimited ids.
 * - Everything else: 2 MiB, the request body limit. It cannot reject anything
 *   that is accepted today; it keeps the bound if the body limit is ever raised.
 * An oversized record is skipped like an invalid vault payload (never stored,
 * never fails the batch).
 */
export const MAX_MULTI_RECORD_DATA_BYTES = 64 * KIB;
export const MAX_RECORD_DATA_BYTES = 2 * MIB;

/**
 * `qaza_ops` (D78) is a log the client keeps bounded: operations older than 90
 * days are folded into one baseline per counter, and above 2,000 operations the
 * fold reaches further forward. An operation is ~150 bytes of JSON, so a full
 * log is ~300 KB; 512 KiB leaves room and still stops a log that is not folded.
 */
export const MAX_QAZA_OPS_DATA_BYTES = 512 * KIB;

export function maxRecordDataBytes(entity: string): number {
  if (entity === "qaza_ops") return MAX_QAZA_OPS_DATA_BYTES;
  return MULTI_RECORD_SYNC_ENTITIES.has(entity)
    ? MAX_MULTI_RECORD_DATA_BYTES
    : MAX_RECORD_DATA_BYTES;
}

/**
 * Per-user quota across all of the account's rows (tombstones included).
 * - Rows: 1,000,000 = ~25 years of the heaviest pattern above.
 * - Bytes: 512 MiB = those rows at ~0.5 KB each, so the row cap binds first
 *   for real data and the byte cap only stops large-payload abuse.
 * A push that would leave the account over a limit is rejected as a whole
 * (413); a push that does not grow the account is always allowed.
 */
export const MAX_SYNC_RECORDS_PER_USER = 1_000_000;
export const MAX_SYNC_BYTES_PER_USER = 512 * MIB;

/**
 * Per-user request limits, for push and for pull separately (fixed windows,
 * `common/durable-rate-limit.ts`).
 * - A first sync is a burst: the client pushes in chunks of <= 400 records and
 *   pulls pages of 500, one request at a time. 600 a minute is 10 requests a
 *   second, more than a sequential client reaches with realistic latency.
 * - 3,000 an hour is 1.2M pushed records / 1.5M pulled records: a full account
 *   at the row quota still syncs inside one window.
 * A normal session uses a few requests a minute.
 */
export const SYNC_RATE_LIMITS = [
  { window: "minute", limit: 600, windowMs: 60_000 },
  { window: "hour", limit: 3_000, windowMs: 60 * 60_000 },
] as const;

/** Paged pull: page size bounds and the default when only a cursor is sent. */
export const MAX_SYNC_PULL_LIMIT = 1_000;
export const DEFAULT_SYNC_PULL_LIMIT = 500;

/**
 * A page is cut once its records' stored JSON reaches this size (it always
 * holds at least one record). With the 2 MiB record cap a page stays under
 * 3.5 MiB, below the 4.5 MB serverless response limit.
 */
export const SYNC_PULL_PAGE_BYTES = Math.floor(1.5 * MIB);

/**
 * How far behind the client's `since` a pull reaches (see `SyncService.pull`).
 * It has to cover (a) the gap between a row being stamped and its transaction
 * committing and (b) clock difference between the API instance that produced
 * `serverTime` and the database that stamps rows. A push transaction is a few
 * statements (milliseconds), "Reset app data" a few seconds, clocks agree to
 * well under a second; two minutes is ~two orders of magnitude of margin.
 * The cost is small: rows written in the last two minutes are sent again and
 * the client's last-write-wins apply ignores them.
 */
export const SYNC_PULL_OVERLAP_MS = 2 * 60_000;

/** Rows per upsert statement (8 parameters each). */
export const SYNC_PUSH_CHUNK_SIZE = 100;
