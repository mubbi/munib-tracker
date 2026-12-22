import "server-only";
import {
  type AdminBroadcastAudience,
  type AdminBroadcastFilters,
  usersTable,
} from "@munib-tracker/db/schema";
import { and, asc, count, gt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  audienceWhereClause,
  buildAudienceUserSelect,
  matchingPushTokenExistsSql,
  normalizeBroadcastFilters,
  notYetDeliveredSql,
} from "./broadcastFilters";

export type AudienceQueryOptions = {
  audience: AdminBroadcastAudience;
  filters?: AdminBroadcastFilters;
  dedupeKeyPrefix?: string;
};

function resolvedFilters(
  _audience: AdminBroadcastAudience,
  filters?: AdminBroadcastFilters,
): AdminBroadcastFilters {
  return normalizeBroadcastFilters(filters ?? {});
}

/** Count users matching audience + filters (optionally excluding already-delivered). */
export async function countAudienceUsers(options: AudienceQueryOptions): Promise<number> {
  const db = getDb();
  const filters = resolvedFilters(options.audience, options.filters);
  const where = audienceWhereClause(options.audience, filters);
  if (!where) return 0;

  const dedupe =
    options.dedupeKeyPrefix != null ? notYetDeliveredSql(options.dedupeKeyPrefix) : undefined;

  const [row] = await db
    .select({ value: count() })
    .from(usersTable)
    .where(dedupe ? and(where, dedupe) : where);
  return Number(row?.value ?? 0);
}

/**
 * Audience users a push can actually reach — at least one push token matching
 * the device filters. Users without a token still get the in-app inbox row.
 */
export async function countPushReachableUsers(options: AudienceQueryOptions): Promise<number> {
  const filters = resolvedFilters(options.audience, options.filters);
  const where = audienceWhereClause(options.audience, filters);
  if (!where) return 0;
  const [row] = await getDb()
    .select({ value: count() })
    .from(usersTable)
    .where(and(where, matchingPushTokenExistsSql(filters)));
  return Number(row?.value ?? 0);
}

/** Paginate user ids (keyset on the uuid PK) for resumable cursor delivery. */
export async function listAudienceUserIds(
  options: AudienceQueryOptions,
  afterUserId: string,
  limit: number,
): Promise<string[]> {
  const db = getDb();
  const filters = resolvedFilters(options.audience, options.filters);
  const { where } = buildAudienceUserSelect(options.audience, filters, options.dedupeKeyPrefix);

  // Keyset cursor over the uuid PK: empty string = start of the audience. `users.id` is a
  // Postgres `uuid`, so comparing it to '' throws "invalid input syntax for type uuid" —
  // only add the `id > cursor` predicate once a real cursor exists.
  const cursor = afterUserId?.trim() ?? "";
  const rows = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(cursor ? and(where, gt(usersTable.id, cursor)) : where)
    .orderBy(asc(usersTable.id))
    .limit(limit);
  return rows.map((r) => r.id);
}

export { normalizeBroadcastFilters };
