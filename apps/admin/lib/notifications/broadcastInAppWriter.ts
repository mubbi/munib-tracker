import "server-only";
import { type AdminBroadcast, inAppNotificationsTable } from "@munib-tracker/db/schema";
import { IN_APP_NOTIFICATION_MAX_ITEMS } from "@munib-tracker/shared/admin-broadcasts";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { ADMIN_ANNOUNCEMENT_KIND } from "./broadcastConstants";

function dedupeKeyForUser(prefix: string, userId: string): string {
  return `${prefix}-${userId}`;
}

async function trimInAppNotificationsForUsers(userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  const db = getDb();
  // Keep the newest N notifications per user (Munib camelCase columns).
  await db.execute(sql`
    delete from in_app_notifications ian
    where ian."userId" in (${sql.join(
      userIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    and ian.id not in (
      select id from (
        select id,
          row_number() over (partition by "userId" order by "createdAt" desc nulls last, id desc) as rn
        from in_app_notifications
        where "userId" in (${sql.join(
          userIds.map((id) => sql`${id}`),
          sql`, `,
        )})
      ) ranked
      where rn <= ${IN_APP_NOTIFICATION_MAX_ITEMS}
    )
  `);
}

export type InAppBatchResult = {
  /** userId → inbox row id, for rows this call inserted. */
  idsByUserId: Map<string, number>;
  /**
   * Users whose inbox row was inserted by THIS call. A user that already had the
   * row (an overlapping or replayed batch) is left out, so callers push only to
   * these users and a replay can never push the same user twice.
   */
  insertedUserIds: string[];
};

/** Bulk insert in-app rows for a batch (one atomic INSERT … ON CONFLICT DO NOTHING). */
export async function bulkInsertInAppNotifications(
  userIds: readonly string[],
  broadcast: AdminBroadcast,
): Promise<InAppBatchResult> {
  const idsByUserId = new Map<string, number>();
  if (userIds.length === 0) return { idsByUserId, insertedUserIds: [] };

  const db = getDb();
  const routeData = {
    ...(broadcast.routeData ?? {}),
    broadcastId: broadcast.id,
  };

  const values = userIds.map((userId) => ({
    userId,
    kind: ADMIN_ANNOUNCEMENT_KIND,
    title: broadcast.title,
    body: broadcast.body,
    subtitle: broadcast.subtitle ?? null,
    routeData,
    broadcastId: broadcast.id,
    dedupeKey: dedupeKeyForUser(broadcast.dedupeKeyPrefix, userId),
  }));

  const inserted = await db
    .insert(inAppNotificationsTable)
    .values(values)
    .onConflictDoNothing({
      target: [inAppNotificationsTable.userId, inAppNotificationsTable.dedupeKey],
    })
    .returning({ id: inAppNotificationsTable.id, userId: inAppNotificationsTable.userId });

  for (const row of inserted) {
    idsByUserId.set(row.userId, row.id);
  }

  // Housekeeping only — a failed trim must not fail (and re-deliver) the batch.
  try {
    await trimInAppNotificationsForUsers(userIds);
  } catch {
    // Retried on the user's next broadcast.
  }
  return { idsByUserId, insertedUserIds: [...idsByUserId.keys()] };
}
