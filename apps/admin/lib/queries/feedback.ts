import "server-only";
import { appFeedbackTable, usersTable } from "@munib-tracker/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type AdminTx, getDb } from "../db";
import {
  type AppFeedbackStatus,
  FEEDBACK_ATTENTION_MAX_RATING,
  FEEDBACK_BULK_MAX,
  feedbackAttentionSince,
} from "../feedback-triage";
import type { ClientPlatform } from "../filter-options";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  normalizeSearchTerm,
  whereAll,
} from "../query-conditions";

export type AppFeedbackFilters = {
  from?: Date;
  to?: Date;
  rating?: number;
  /** Only ratings at or below this (e.g. 2 for "1–2★"). */
  maxRating?: number;
  /** One product user's submissions (support + super_admin only — callers gate it). */
  userId?: string;
  platform?: ClientPlatform;
  triggerId?: string;
  /** Triage status tab (D83). */
  status?: AppFeedbackStatus;
  q?: string;
  /** Match `q` against user email / device id too (support + super_admin only). */
  includeUserIdentity?: boolean;
};

export function appFeedbackWhere(filters: AppFeedbackFilters): SQL | undefined {
  const trimmedQ = normalizeSearchTerm(filters.q);
  const pattern = trimmedQ ? containsPattern(trimmedQ) : "";
  return whereAll([
    dateRangeOn(appFeedbackTable.createdAt, filters.from, filters.to),
    filters.rating !== undefined ? eq(appFeedbackTable.rating, filters.rating) : undefined,
    filters.maxRating !== undefined ? lte(appFeedbackTable.rating, filters.maxRating) : undefined,
    filters.userId
      ? isUuid(filters.userId)
        ? eq(appFeedbackTable.userId, filters.userId)
        : sql`false`
      : undefined,
    filters.platform ? eq(appFeedbackTable.platform, filters.platform) : undefined,
    filters.triggerId ? eq(appFeedbackTable.triggerId, filters.triggerId) : undefined,
    filters.status ? eq(appFeedbackTable.status, filters.status) : undefined,
    trimmedQ
      ? or(
          ilike(appFeedbackTable.message, pattern),
          filters.includeUserIdentity ? ilike(appFeedbackTable.deviceId, pattern) : undefined,
          filters.includeUserIdentity ? ilike(usersTable.email, pattern) : undefined,
        )
      : undefined,
  ]);
}

export async function listAppFeedback(limit = 100, offset = 0, filters: AppFeedbackFilters = {}) {
  const db = getDb();
  const where = appFeedbackWhere(filters);
  return db
    .select({
      id: appFeedbackTable.id,
      deviceId: appFeedbackTable.deviceId,
      userId: appFeedbackTable.userId,
      userEmail: usersTable.email,
      rating: appFeedbackTable.rating,
      message: appFeedbackTable.message,
      source: appFeedbackTable.source,
      triggerId: appFeedbackTable.triggerId,
      appVersion: appFeedbackTable.appVersion,
      platform: appFeedbackTable.platform,
      locale: appFeedbackTable.locale,
      status: appFeedbackTable.status,
      adminNotes: appFeedbackTable.adminNotes,
      triagedAt: appFeedbackTable.triagedAt,
      createdAt: appFeedbackTable.createdAt,
    })
    .from(appFeedbackTable)
    .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
    .where(where)
    .orderBy(desc(appFeedbackTable.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function getAppFeedbackStats(filters: AppFeedbackFilters = {}) {
  const db = getDb();
  const where = appFeedbackWhere(filters);
  const [totals, byRating, byTrigger, byPlatform] = await Promise.all([
    db
      .select({
        total: count(),
        withMessage: sql<number>`count(*) filter (where ${appFeedbackTable.message} is not null and trim(${appFeedbackTable.message}) != '')`,
        avgRating: sql<string | null>`avg(${appFeedbackTable.rating})`,
        lowRated: sql<number>`count(*) filter (where ${appFeedbackTable.rating} <= 2)`,
      })
      .from(appFeedbackTable)
      .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
      .where(where),
    db
      .select({ rating: appFeedbackTable.rating, count: count() })
      .from(appFeedbackTable)
      .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
      .where(where)
      .groupBy(appFeedbackTable.rating)
      .orderBy(appFeedbackTable.rating),
    db
      .select({ triggerId: appFeedbackTable.triggerId, count: count() })
      .from(appFeedbackTable)
      .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
      .where(where)
      .groupBy(appFeedbackTable.triggerId)
      .orderBy(desc(count())),
    db
      .select({ platform: appFeedbackTable.platform, count: count() })
      .from(appFeedbackTable)
      .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
      .where(where)
      .groupBy(appFeedbackTable.platform)
      .orderBy(desc(count())),
  ]);

  const row = totals[0];
  return {
    total: row?.total ?? 0,
    withMessage: Number(row?.withMessage ?? 0),
    avgRating: row?.avgRating != null ? Number(row.avgRating) : null,
    lowRated: Number(row?.lowRated ?? 0),
    byRating,
    byTrigger,
    byPlatform,
  };
}

/** Rows per triage status for the tabs (every filter except the status itself). */
export async function getAppFeedbackStatusCounts(filters: AppFeedbackFilters = {}) {
  const where = appFeedbackWhere({ ...filters, status: undefined });
  const rows = await getDb()
    .select({ status: appFeedbackTable.status, count: count() })
    .from(appFeedbackTable)
    .leftJoin(usersTable, eq(appFeedbackTable.userId, usersTable.id))
    .where(where)
    .groupBy(appFeedbackTable.status);
  return rows.map((r) => ({ status: r.status, count: Number(r.count) }));
}

/** Attention badge (D83): recent, untriaged, unhappy feedback. */
export async function countFeedbackNeedingAttention(now = new Date()): Promise<number> {
  const [row] = await getDb()
    .select({ count: count() })
    .from(appFeedbackTable)
    .where(
      and(
        eq(appFeedbackTable.status, "new"),
        lte(appFeedbackTable.rating, FEEDBACK_ATTENTION_MAX_RATING),
        gte(appFeedbackTable.createdAt, feedbackAttentionSince(now)),
      ),
    );
  return Number(row?.count ?? 0);
}

/**
 * Set one row's status + notes; returns the previous values (null when the
 * row is gone). Runs inside the caller's transaction, row locked first.
 */
export async function updateAppFeedbackTriage(
  tx: AdminTx,
  id: string,
  input: { status: AppFeedbackStatus; adminNotes: string | null; now: Date },
) {
  const [previous] = await tx
    .select({ status: appFeedbackTable.status, adminNotes: appFeedbackTable.adminNotes })
    .from(appFeedbackTable)
    .where(eq(appFeedbackTable.id, id))
    .for("update");
  if (!previous) return null;
  await tx
    .update(appFeedbackTable)
    .set({ status: input.status, adminNotes: input.adminNotes, triagedAt: input.now })
    .where(eq(appFeedbackTable.id, id));
  return previous;
}

/**
 * Lock the `new` rows among `ids` (oldest first, at most FEEDBACK_BULK_MAX) and
 * mark them `reviewed`. Rows already triaged are left alone.
 */
export async function bulkMarkAppFeedbackReviewed(tx: AdminTx, ids: string[], now: Date) {
  if (ids.length === 0) return [];
  const locked = await tx
    .select({ id: appFeedbackTable.id })
    .from(appFeedbackTable)
    .where(and(inArray(appFeedbackTable.id, ids), eq(appFeedbackTable.status, "new")))
    .orderBy(asc(appFeedbackTable.createdAt))
    .limit(FEEDBACK_BULK_MAX)
    .for("update");
  if (locked.length === 0) return [];
  return tx
    .update(appFeedbackTable)
    .set({ status: "reviewed", triagedAt: now })
    .where(
      inArray(
        appFeedbackTable.id,
        locked.map((r) => r.id),
      ),
    )
    .returning({ id: appFeedbackTable.id });
}
