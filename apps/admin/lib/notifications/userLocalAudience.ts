import "server-only";
import {
  type AdminBroadcast,
  adminBroadcastDeliveriesTable,
  adminBroadcastsTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { BROADCAST_ACTIVE_STATUSES } from "./broadcastCompletion";
import {
  audienceWhereClause,
  normalizeBroadcastFilters,
  notYetDeliveredSql,
} from "./broadcastFilters";
import { FALLBACK_TIME_ZONE } from "./localTime";

/**
 * Data access for per-user local-time (`user_local`) delivery.
 *
 * A user's zone is the IANA zone of their most recently updated push token
 * (`push_tokens."timeZone"`, by `updatedAt`, the same rule the API uses). NULL
 * (older app build), no token at all, or a name this runtime doesn't recognise
 * (newer tzdata) all mean UTC — zone names are only interpreted via Intl, never
 * compared against a hard-coded list.
 * Delivery is tracked per user in `admin_broadcast_deliveries` — not with the
 * ascending cursor immediate sends use — because zones become due at different
 * times over ~26 h and a user's zone can change in between.
 */

/** SQL for a user's delivery zone (raw string; unknown names are mapped to UTC in JS). */
export const userTimeZoneSql = sql<string>`coalesce((
  select pt."timeZone" from push_tokens pt
  where pt."userId" = ${usersTable.id}
  order by pt."updatedAt" desc nulls last, pt.id desc
  limit 1
), ${FALLBACK_TIME_ZONE})`;

/** Users of `broadcast`'s audience not yet claimed by any of its batches. */
function undeliveredAudienceWhere(broadcast: AdminBroadcast): SQL | undefined {
  const filters = normalizeBroadcastFilters(broadcast.filters ?? {});
  return and(
    audienceWhereClause(broadcast.audience, filters),
    sql`not exists (
      select 1 from ${adminBroadcastDeliveriesTable} d
      where d."broadcast_id" = ${broadcast.id} and d."user_id" = ${usersTable.id}
    )`,
    // In-app broadcasts also skip users who already hold this broadcast's inbox row.
    broadcast.sendInApp ? notYetDeliveredSql(broadcast.dedupeKeyPrefix) : undefined,
  );
}

export type ZoneGroup = { timeZone: string; users: number };

/** Undelivered audience users grouped by delivery zone. */
export async function listUndeliveredZoneGroups(broadcast: AdminBroadcast): Promise<ZoneGroup[]> {
  const rows = await getDb()
    .select({ timeZone: userTimeZoneSql, users: count() })
    .from(usersTable)
    .where(undeliveredAudienceWhere(broadcast))
    .groupBy(userTimeZoneSql);
  return rows.map((row) => ({ timeZone: row.timeZone, users: Number(row.users) }));
}

/** Next batch of undelivered users whose zone is in `zones` (raw zone strings). */
export async function listDueUndeliveredUserIds(
  broadcast: AdminBroadcast,
  zones: readonly string[],
  limit: number,
): Promise<string[]> {
  if (zones.length === 0) return [];
  const rows = await getDb()
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(undeliveredAudienceWhere(broadcast), inArray(userTimeZoneSql, [...zones])))
    .orderBy(asc(usersTable.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/**
 * Claim users for delivery: insert their delivery rows and return only the
 * users THIS call inserted (a concurrent worker that inserted first wins).
 * Nothing is claimed once the broadcast is no longer active (Cancel wins).
 */
export function buildClaimUsersQuery(broadcastId: number, userIds: readonly string[]) {
  const values = sql.join(
    userIds.map((id) => sql`(${id}::uuid)`),
    sql`, `,
  );
  const active = sql.join(
    BROADCAST_ACTIVE_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  return sql`
    insert into ${adminBroadcastDeliveriesTable} ("broadcast_id", "user_id")
    select ${broadcastId}, u.id from (values ${values}) as u(id)
    where exists (
      select 1 from ${adminBroadcastsTable} b
      where b.id = ${broadcastId} and b.status in (${active})
    )
    on conflict do nothing
    returning "user_id"
  `;
}

export async function claimUserLocalDeliveries(
  broadcastId: number,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const result = await getDb().execute<{ user_id: string }>(
    buildClaimUsersQuery(broadcastId, userIds),
  );
  return result.rows.map((row) => row.user_id);
}

/** Undo claims when a batch failed before anything was pushed (resume re-delivers them). */
export async function releaseUserLocalDeliveries(
  broadcastId: number,
  userIds: readonly string[],
): Promise<void> {
  if (userIds.length === 0) return;
  await getDb()
    .delete(adminBroadcastDeliveriesTable)
    .where(
      and(
        eq(adminBroadcastDeliveriesTable.broadcastId, broadcastId),
        inArray(adminBroadcastDeliveriesTable.userId, [...userIds]),
      ),
    );
}

/** Mark a user_local broadcast `processing` once its first zone is due (active statuses only). */
export async function markUserLocalProcessing(
  broadcast: AdminBroadcast,
  now: Date,
): Promise<AdminBroadcast | null> {
  if (broadcast.status === "processing") return broadcast;
  const [row] = await getDb()
    .update(adminBroadcastsTable)
    .set({
      status: "processing",
      startedAt: sql`coalesce(${adminBroadcastsTable.startedAt}, ${now})`,
    })
    .where(
      and(
        eq(adminBroadcastsTable.id, broadcast.id),
        inArray(adminBroadcastsTable.status, [...BROADCAST_ACTIVE_STATUSES]),
      ),
    )
    .returning();
  return row ?? null;
}
