import "server-only";
import {
  authSessionsTable,
  liveActivityPushTokensTable,
  pushTokensTable,
  surfacePushRegistrationsTable,
  syncRecordsTable,
  userMediaTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { count, desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { isUuid } from "../query-conditions";

export type UserMediaFilters = {
  /** Only this user's uploads (ignored unless a UUID). */
  userId?: string;
};

function mediaWhere(filters: UserMediaFilters) {
  return filters.userId && isUuid(filters.userId)
    ? eq(userMediaTable.userId, filters.userId.toLowerCase())
    : undefined;
}

export async function listUserMedia(limit = 50, offset = 0, filters: UserMediaFilters = {}) {
  const db = getDb();
  return db
    .select({
      id: userMediaTable.id,
      userId: userMediaTable.userId,
      userEmail: usersTable.email,
      mimeType: userMediaTable.mimeType,
      filename: userMediaTable.filename,
      sizeBytes: userMediaTable.sizeBytes,
      storagePath: userMediaTable.storagePath,
      createdAt: userMediaTable.createdAt,
    })
    .from(userMediaTable)
    .leftJoin(usersTable, eq(userMediaTable.userId, usersTable.id))
    .where(mediaWhere(filters))
    .orderBy(desc(userMediaTable.createdAt))
    .limit(limit)
    .offset(offset);
}

/** Row count and total bytes for the (filtered) media list. */
export async function getUserMediaTotals(
  filters: UserMediaFilters = {},
): Promise<{ count: number; bytes: number }> {
  const db = getDb();
  const [row] = await db
    .select({
      count: count(),
      bytes: sql<number>`coalesce(sum(${userMediaTable.sizeBytes}), 0)`,
    })
    .from(userMediaTable)
    .where(mediaWhere(filters));
  return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
}

/**
 * Sync volume per entity. `latest` is the server write time (`serverUpdatedAt`),
 * not `updatedAt` — that is the editing device's clock and can sit in the future.
 * Tombstones (`deletedAt` set) are counted apart from live records.
 */
export async function getSyncEntityCounts() {
  const db = getDb();
  return db
    .select({
      entity: syncRecordsTable.entity,
      count: count(),
      live: sql<number>`count(*) filter (where ${syncRecordsTable.deletedAt} is null)`,
      deleted: sql<number>`count(*) filter (where ${syncRecordsTable.deletedAt} is not null)`,
      users: sql<number>`count(distinct ${syncRecordsTable.userId})`,
      latest: sql<Date | string | null>`max(${syncRecordsTable.serverUpdatedAt})`,
    })
    .from(syncRecordsTable)
    .groupBy(syncRecordsTable.entity)
    .orderBy(desc(count()));
}

const n = (value: unknown) => Number(value ?? 0);

/** Headline numbers + device breakdown for Sync & devices (aggregates only). */
export async function getSyncOverview(now: Date = new Date()) {
  const db = getDb();
  const [sessions, tokens, tokensByClient, tokensByKind, sync, liveActivities, surface] =
    await Promise.all([
      db
        .select({
          total: count(),
          active: sql<number>`count(*) filter (where ${authSessionsTable.refreshExpiresAt} > ${now})`,
        })
        .from(authSessionsTable),
      db
        .select({
          total: count(),
          withTimeZone: sql<number>`count(*) filter (where ${pushTokensTable.timeZone} is not null)`,
          users: sql<number>`count(distinct ${pushTokensTable.userId})`,
        })
        .from(pushTokensTable),
      db
        .select({ key: pushTokensTable.clientPlatform, count: count() })
        .from(pushTokensTable)
        .groupBy(pushTokensTable.clientPlatform)
        .orderBy(desc(count())),
      db
        .select({ key: pushTokensTable.platform, count: count() })
        .from(pushTokensTable)
        .groupBy(pushTokensTable.platform)
        .orderBy(desc(count())),
      db
        .select({
          total: count(),
          live: sql<number>`count(*) filter (where ${syncRecordsTable.deletedAt} is null)`,
          users: sql<number>`count(distinct ${syncRecordsTable.userId})`,
        })
        .from(syncRecordsTable),
      db.select({ total: count() }).from(liveActivityPushTokensTable),
      db
        .select({
          total: count(),
          active: sql<number>`count(*) filter (where ${surfacePushRegistrationsTable.status} = 'active')`,
        })
        .from(surfacePushRegistrationsTable),
    ]);

  return {
    sessions: { total: n(sessions[0]?.total), active: n(sessions[0]?.active) },
    pushTokens: {
      total: n(tokens[0]?.total),
      withTimeZone: n(tokens[0]?.withTimeZone),
      users: n(tokens[0]?.users),
      byClientPlatform: tokensByClient.map((r) => ({ key: r.key, count: n(r.count) })),
      byKind: tokensByKind.map((r) => ({ key: r.key, count: n(r.count) })),
    },
    sync: {
      total: n(sync[0]?.total),
      live: n(sync[0]?.live),
      deleted: n(sync[0]?.total) - n(sync[0]?.live),
      users: n(sync[0]?.users),
    },
    liveActivityTokens: n(liveActivities[0]?.total),
    surfacePush: { total: n(surface[0]?.total), active: n(surface[0]?.active) },
  };
}
