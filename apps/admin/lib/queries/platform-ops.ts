import "server-only";
import { inAppNotificationsTable, usersTable } from "@munib-tracker/db/schema";
import { inboxRetentionCutoffs } from "@munib-tracker/shared/admin-ops";
import { GUEST_PURGE_DEFAULT_DAYS } from "@munib-tracker/shared/guest-retention";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { UNVERIFIED_GUEST_SQL } from "../guest-quality";

/**
 * Database-side ops stats for `/platform`: table sizes, inbox growth and the
 * unverified-guest cleanup backlog. Read-only, cached per instance for 5
 * minutes (the size functions walk the catalog; the counts scan two tables).
 */

const DAY_MS = 86_400_000;
export const TABLE_SIZE_LIMIT = 15;
const TTL_MS = 5 * 60_000;

type Rows = Record<string, unknown>[];

async function rows(query: ReturnType<typeof sql>): Promise<Rows> {
  const result = await getDb().execute(query);
  return result.rows as Rows;
}

export type TableSize = { name: string; bytes: number; estimatedRows: number | null };

async function loadDatabaseStats(now: Date) {
  // ISO strings (UTC wall time) — a raw `Date` param is serialised in the server zone.
  // Rows the API's inbox sweep (D81) will delete on its next runs.
  const { readBefore, allBefore } = inboxRetentionCutoffs(now);
  const purgeBefore = new Date(now.getTime() - GUEST_PURGE_DEFAULT_DAYS * DAY_MS).toISOString();
  const n = inAppNotificationsTable;
  const [database, tables, inbox, guests] = await Promise.all([
    rows(sql`select pg_database_size(current_database())::bigint as bytes`),
    // `reltuples` is the planner's estimate (-1 until the table is first analyzed).
    rows(sql`
      select c.relname as name,
             pg_total_relation_size(c.oid)::bigint as bytes,
             c.reltuples::bigint as rows
      from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
      where c.relkind in ('r', 'p') and ns.nspname = current_schema()
      order by 2 desc
      limit ${TABLE_SIZE_LIMIT}`),
    rows(sql`
      select count(*)::int as total,
             count(*) filter (where ${n.readAt} is null)::int as unread,
             count(*) filter (where ${n.broadcastId} is not null)::int as "fromBroadcasts",
             count(*) filter (where (${n.readAt} is not null and ${n.createdAt} < ${readBefore.toISOString()}::timestamp)
                                 or ${n.createdAt} < ${allBefore.toISOString()}::timestamp)::int as purgeable,
             min(${n.createdAt}) at time zone 'UTC' as oldest
      from ${n}`),
    rows(sql`
      select count(*) filter (where ${UNVERIFIED_GUEST_SQL})::int as unverified,
             count(*) filter (where ${UNVERIFIED_GUEST_SQL} and ${usersTable.createdAt} < ${purgeBefore}::timestamp)::int as eligible
      from ${usersTable}`),
  ]);
  const inboxRow = inbox[0] ?? {};
  const guestRow = guests[0] ?? {};
  return {
    databaseBytes: Number(database[0]?.bytes ?? 0),
    tables: tables.map(
      (r): TableSize => ({
        name: String(r.name),
        bytes: Number(r.bytes ?? 0),
        estimatedRows: Number(r.rows) >= 0 ? Number(r.rows) : null,
      }),
    ),
    inbox: {
      total: Number(inboxRow.total ?? 0),
      unread: Number(inboxRow.unread ?? 0),
      fromBroadcasts: Number(inboxRow.fromBroadcasts ?? 0),
      purgeable: Number(inboxRow.purgeable ?? 0),
      oldestAt: inboxRow.oldest ? new Date(inboxRow.oldest as string | Date) : null,
    },
    guestCleanup: {
      unverified: Number(guestRow.unverified ?? 0),
      eligible: Number(guestRow.eligible ?? 0),
      purgeAfterDays: GUEST_PURGE_DEFAULT_DAYS,
    },
  };
}

export type DatabaseOpsStats = Awaited<ReturnType<typeof loadDatabaseStats>> & {
  generatedAt: Date;
};

let cached: DatabaseOpsStats | null = null;

/** Null when the database is unreachable — the page keeps rendering its other cards. */
export async function getDatabaseOpsStats(now = new Date()): Promise<DatabaseOpsStats | null> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < TTL_MS) return cached;
  try {
    cached = { ...(await loadDatabaseStats(now)), generatedAt: now };
    return cached;
  } catch {
    return null;
  }
}
