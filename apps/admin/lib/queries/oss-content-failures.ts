import "server-only";
import { ossContentDownloadFailuresTable, usersTable } from "@munib-tracker/db/schema";
import { and, count, desc, eq, ilike, max, ne, or, type SQL, sql } from "drizzle-orm";
import { getDb } from "../db";
import type { ClientPlatform } from "../filter-options";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  normalizeSearchTerm,
  whereAll,
} from "../query-conditions";

export type OssContentFailureFilters = {
  from?: Date;
  to?: Date;
  contentKind?: string;
  errorCode?: string;
  sourceProvider?: string;
  /** Exact content key (drill-down from "Top failing content"). */
  contentKey?: string;
  platform?: ClientPlatform;
  q?: string;
  /** Match `q` against user email / device id too (support + super_admin only). */
  includeUserIdentity?: boolean;
};

export function ossFailureWhere(filters: OssContentFailureFilters): SQL | undefined {
  const trimmedQ = normalizeSearchTerm(filters.q);
  const pattern = trimmedQ ? containsPattern(trimmedQ) : "";
  return whereAll([
    dateRangeOn(ossContentDownloadFailuresTable.createdAt, filters.from, filters.to),
    filters.contentKind
      ? eq(ossContentDownloadFailuresTable.contentKind, filters.contentKind)
      : undefined,
    filters.errorCode
      ? eq(ossContentDownloadFailuresTable.errorCode, filters.errorCode)
      : undefined,
    filters.sourceProvider
      ? eq(ossContentDownloadFailuresTable.sourceProvider, filters.sourceProvider)
      : undefined,
    filters.contentKey
      ? eq(ossContentDownloadFailuresTable.contentKey, filters.contentKey)
      : undefined,
    filters.platform ? eq(ossContentDownloadFailuresTable.platform, filters.platform) : undefined,
    trimmedQ
      ? or(
          ilike(ossContentDownloadFailuresTable.contentKey, pattern),
          ilike(ossContentDownloadFailuresTable.sourceUrl, pattern),
          ilike(ossContentDownloadFailuresTable.errorMessage, pattern),
          ilike(ossContentDownloadFailuresTable.sourceProvider, pattern),
          filters.includeUserIdentity ? ilike(usersTable.email, pattern) : undefined,
          sql`${ossContentDownloadFailuresTable.contentMeta}::text ilike ${pattern}`,
        )
      : undefined,
  ]);
}

export async function listOssContentFailures(
  limit = 100,
  offset = 0,
  filters: OssContentFailureFilters = {},
) {
  const db = getDb();
  const where = ossFailureWhere(filters);
  return db
    .select({
      id: ossContentDownloadFailuresTable.id,
      userId: ossContentDownloadFailuresTable.userId,
      userEmail: usersTable.email,
      contentKind: ossContentDownloadFailuresTable.contentKind,
      contentKey: ossContentDownloadFailuresTable.contentKey,
      sourceProvider: ossContentDownloadFailuresTable.sourceProvider,
      sourceUrl: ossContentDownloadFailuresTable.sourceUrl,
      contentMeta: ossContentDownloadFailuresTable.contentMeta,
      errorCode: ossContentDownloadFailuresTable.errorCode,
      errorMessage: ossContentDownloadFailuresTable.errorMessage,
      httpStatus: ossContentDownloadFailuresTable.httpStatus,
      appVersion: ossContentDownloadFailuresTable.appVersion,
      platform: ossContentDownloadFailuresTable.platform,
      locale: ossContentDownloadFailuresTable.locale,
      translationLocale: ossContentDownloadFailuresTable.translationLocale,
      createdAt: ossContentDownloadFailuresTable.createdAt,
    })
    .from(ossContentDownloadFailuresTable)
    .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
    .where(where)
    .orderBy(desc(ossContentDownloadFailuresTable.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function getOssContentFailureById(id: string) {
  if (!isUuid(id)) return null;
  const db = getDb();
  const rows = await db
    .select({
      id: ossContentDownloadFailuresTable.id,
      userId: ossContentDownloadFailuresTable.userId,
      userEmail: usersTable.email,
      contentKind: ossContentDownloadFailuresTable.contentKind,
      contentKey: ossContentDownloadFailuresTable.contentKey,
      sourceProvider: ossContentDownloadFailuresTable.sourceProvider,
      sourceUrl: ossContentDownloadFailuresTable.sourceUrl,
      contentMeta: ossContentDownloadFailuresTable.contentMeta,
      errorCode: ossContentDownloadFailuresTable.errorCode,
      errorMessage: ossContentDownloadFailuresTable.errorMessage,
      httpStatus: ossContentDownloadFailuresTable.httpStatus,
      appVersion: ossContentDownloadFailuresTable.appVersion,
      platform: ossContentDownloadFailuresTable.platform,
      locale: ossContentDownloadFailuresTable.locale,
      translationLocale: ossContentDownloadFailuresTable.translationLocale,
      createdAt: ossContentDownloadFailuresTable.createdAt,
    })
    .from(ossContentDownloadFailuresTable)
    .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
    .where(eq(ossContentDownloadFailuresTable.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function getOssContentFailureStats(filters: OssContentFailureFilters = {}) {
  const db = getDb();
  const where = ossFailureWhere(filters);
  // Provider dropdown options ignore the provider filter itself — otherwise a
  // selected provider leaves only itself to choose from.
  const providerWhere = ossFailureWhere({ ...filters, sourceProvider: undefined });
  const [totals, byKind, byError, byProvider, topKeys] = await Promise.all([
    db
      .select({
        total: count(),
        affectedUsers: sql<number>`count(distinct ${ossContentDownloadFailuresTable.userId})`,
      })
      .from(ossContentDownloadFailuresTable)
      .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
      .where(where),
    db
      .select({
        contentKind: ossContentDownloadFailuresTable.contentKind,
        count: count(),
      })
      .from(ossContentDownloadFailuresTable)
      .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
      .where(where)
      .groupBy(ossContentDownloadFailuresTable.contentKind)
      .orderBy(desc(count())),
    db
      .select({
        errorCode: ossContentDownloadFailuresTable.errorCode,
        count: count(),
      })
      .from(ossContentDownloadFailuresTable)
      .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
      .where(where)
      .groupBy(ossContentDownloadFailuresTable.errorCode)
      .orderBy(desc(count())),
    db
      .select({
        sourceProvider: ossContentDownloadFailuresTable.sourceProvider,
        count: count(),
      })
      .from(ossContentDownloadFailuresTable)
      .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
      .where(providerWhere)
      .groupBy(ossContentDownloadFailuresTable.sourceProvider)
      .orderBy(desc(count())),
    db
      .select({
        contentKind: ossContentDownloadFailuresTable.contentKind,
        contentKey: ossContentDownloadFailuresTable.contentKey,
        count: count(),
        affectedUsers: sql<number>`count(distinct ${ossContentDownloadFailuresTable.userId})`,
        // `max()` maps through the column: the UTC timestamp parses as UTC (a raw
        // sql<Date> field comes back as a zone-less string read in local time).
        lastSeen: max(ossContentDownloadFailuresTable.createdAt),
      })
      .from(ossContentDownloadFailuresTable)
      .leftJoin(usersTable, eq(ossContentDownloadFailuresTable.userId, usersTable.id))
      .where(where)
      .groupBy(
        ossContentDownloadFailuresTable.contentKind,
        ossContentDownloadFailuresTable.contentKey,
      )
      .orderBy(desc(count()))
      .limit(10),
  ]);

  return {
    total: totals[0]?.total ?? 0,
    affectedUsers: Number(totals[0]?.affectedUsers ?? 0),
    byKind,
    byError,
    // Keep the active provider selectable even when other filters leave it with 0 rows.
    byProvider:
      filters.sourceProvider &&
      !byProvider.some((row) => row.sourceProvider === filters.sourceProvider)
        ? [...byProvider, { sourceProvider: filters.sourceProvider, count: 0 }]
        : byProvider,
    topKeys: topKeys.map((row) => ({
      ...row,
      affectedUsers: Number(row.affectedUsers),
    })),
  };
}

/**
 * Other failures for the same content key (newest first) plus their total and
 * distinct-user count — is this one device, or broken upstream for everyone?
 */
export async function getOssFailuresForKey(contentKey: string, excludeId: string, limit = 10) {
  const db = getDb();
  const sameKey = and(
    eq(ossContentDownloadFailuresTable.contentKey, contentKey),
    ne(ossContentDownloadFailuresTable.id, excludeId),
  );
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: ossContentDownloadFailuresTable.id,
        errorCode: ossContentDownloadFailuresTable.errorCode,
        httpStatus: ossContentDownloadFailuresTable.httpStatus,
        sourceProvider: ossContentDownloadFailuresTable.sourceProvider,
        platform: ossContentDownloadFailuresTable.platform,
        appVersion: ossContentDownloadFailuresTable.appVersion,
        createdAt: ossContentDownloadFailuresTable.createdAt,
      })
      .from(ossContentDownloadFailuresTable)
      .where(sameKey)
      .orderBy(desc(ossContentDownloadFailuresTable.createdAt))
      .limit(limit),
    db
      .select({
        total: count(),
        affectedUsers: sql<number>`count(distinct ${ossContentDownloadFailuresTable.userId})`,
      })
      .from(ossContentDownloadFailuresTable)
      .where(sameKey),
  ]);
  return {
    rows,
    total: totals?.total ?? 0,
    affectedUsers: Number(totals?.affectedUsers ?? 0),
  };
}
