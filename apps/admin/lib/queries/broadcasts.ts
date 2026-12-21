import "server-only";
import { adminBroadcastsTable, cronRunsTable } from "@munib-tracker/db/schema";
import { and, desc, eq, ilike, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getAdminEnv } from "@/lib/env";
import { broadcastCronHealth } from "@/lib/notifications/broadcastCronHealth";
import type { BroadcastHistoryFilters } from "@/lib/notifications/broadcastHistory";
import { containsPattern } from "@/lib/query-conditions";

/** The only admin cron bucket (`lib/admin-cron-buckets.ts`). */
const PROCESS_BROADCASTS_BUCKET = "process-broadcasts";

function historyWhere(filters: BroadcastHistoryFilters): SQL | undefined {
  return and(
    filters.status ? eq(adminBroadcastsTable.status, filters.status) : undefined,
    filters.scheduleMode ? eq(adminBroadcastsTable.scheduleMode, filters.scheduleMode) : undefined,
    filters.category ? eq(adminBroadcastsTable.category, filters.category) : undefined,
    filters.q ? ilike(adminBroadcastsTable.title, containsPattern(filters.q)) : undefined,
  );
}

/** Newest-first broadcast history page (`offset` from `pageOffset(page)`). */
export async function listAdminBroadcasts(
  limit = 20,
  offset = 0,
  filters: BroadcastHistoryFilters = {},
) {
  const db = getDb();
  return db
    .select()
    .from(adminBroadcastsTable)
    .where(historyWhere(filters))
    .orderBy(desc(adminBroadcastsTable.createdAt), desc(adminBroadcastsTable.id))
    .limit(limit)
    .offset(offset);
}

export type AdminBroadcastRow = Awaited<ReturnType<typeof listAdminBroadcasts>>[number];

/** One broadcast (e.g. the source of a "Duplicate" draft), or null. */
export async function getAdminBroadcast(id: number): Promise<AdminBroadcastRow | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [row] = await getDb()
    .select()
    .from(adminBroadcastsTable)
    .where(eq(adminBroadcastsTable.id, id))
    .limit(1);
  return row ?? null;
}

/** Latest recorded run of a cron bucket (health check for scheduled sends). */
export async function getLatestCronRun(bucketId: string) {
  const [row] = await getDb()
    .select({
      startedAt: cronRunsTable.startedAt,
      status: cronRunsTable.status,
      errorMessage: cronRunsTable.errorMessage,
    })
    .from(cronRunsTable)
    .where(eq(cronRunsTable.bucketId, bucketId))
    .orderBy(desc(cronRunsTable.startedAt))
    .limit(1);
  return row ?? null;
}

/** Cron health for the broadcast pages (kill switch, secret, latest `process-broadcasts` run). */
export async function getBroadcastCronHealth() {
  const env = getAdminEnv();
  const lastRun = await getLatestCronRun(PROCESS_BROADCASTS_BUCKET);
  return {
    ...broadcastCronHealth({
      disabled: env.CRON_DISABLED,
      secretConfigured: Boolean(env.ADMIN_CRON_SECRET),
      lastRun,
    }),
    lastRun,
  };
}
