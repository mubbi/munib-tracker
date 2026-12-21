import "server-only";
import {
  adminBroadcastsTable,
  appFeedbackTable,
  appVersionsTable,
  authSessionsTable,
  contentReportsTable,
  cronRunsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { and, count, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import type { ApiCronRun } from "../api-cron-health";
import { APP_VERSION_PLATFORMS } from "../app-versions";
import { fillDailyCounts, resolveAbuseWindow } from "../auth-abuse";
import { type AdminExecutor, getDb } from "../db";
import type { ClientPlatform } from "../filter-options";
import {
  COUNTED_USER_SQL,
  LINKED_USER_SQL,
  SIGNUP_PERSON_SQL,
  UNVERIFIED_GUEST_SQL,
  VERIFIED_GUEST_SQL,
} from "../guest-quality";
import { AUTH_SESSION_LAST_ACTIVE_SQL, dateRangeOn, whereAll } from "../query-conditions";
import { OPEN_REPORT_STATUSES } from "./reports";

export type MetricsDateRange = {
  from?: Date;
  to?: Date;
};

export type DashboardMetricsFilters = MetricsDateRange & {
  platform?: ClientPlatform;
};

/** Auth & abuse has no platform column to filter on (users / auth_sessions carry none). */
export type AuthAbuseFilters = MetricsDateRange;

function daysAgo(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

/**
 * User totals for the dashboard in one scan. "People" are linked accounts plus
 * verified guests (`COUNTED_USER_SQL`): guests that only ever had one
 * never-refreshed session — crawler renders and one-off bounces — are reported
 * separately as `unverifiedGuests` and never inflate totals or sign-ups.
 * `total` / `people` and the rolling `signups7d` / `signups30d` are always
 * relative to now; `inPeriod`, `linked` and the guest splits follow the
 * selected period (all time without one).
 */
export function buildUserTotalsQuery(db: AdminExecutor, range: MetricsDateRange) {
  const since7d = daysAgo(7);
  const since30d = daysAgo(30);
  // Period condition for the FILTER clauses; `true` without a period.
  const inRange = dateRangeOn(usersTable.createdAt, range.from, range.to) ?? sql`true`;
  return db
    .select({
      total: sql<number>`count(*)`,
      people: sql<number>`count(*) filter (where ${COUNTED_USER_SQL})`,
      inPeriod: sql<number>`count(*) filter (where ${COUNTED_USER_SQL} and ${inRange})`,
      verifiedGuests: sql<number>`count(*) filter (where ${VERIFIED_GUEST_SQL} and ${inRange})`,
      unverifiedGuests: sql<number>`count(*) filter (where ${UNVERIFIED_GUEST_SQL} and ${inRange})`,
      linked: sql<number>`count(*) filter (where ${LINKED_USER_SQL} and ${inRange})`,
      // Rolling windows: a card titled "7d / 30d" must not read "0 / 0" under an old custom range.
      signups7d: sql<number>`count(*) filter (where ${SIGNUP_PERSON_SQL} and ${usersTable.createdAt} >= ${since7d})`,
      signups30d: sql<number>`count(*) filter (where ${SIGNUP_PERSON_SQL} and ${usersTable.createdAt} >= ${since30d})`,
    })
    .from(usersTable);
}

/** Days shown in the dashboard's daily sign-ups chart. */
export const SIGNUP_TREND_DAYS = 30;

export type SignupTrendDay = {
  day: string;
  linked: number;
  verifiedGuests: number;
  unverifiedGuests: number;
};

/** `YYYY-MM-DD` UTC day of a user's sign-up (independent of the DB session TimeZone). */
export function signupTrendDaySql() {
  return sql<string>`to_char(${usersTable.createdAt}::date, 'YYYY-MM-DD')`;
}

/** Daily new accounts for the last {@link SIGNUP_TREND_DAYS} days (UTC days), split by quality. */
export async function getSignupTrend(db: AdminExecutor = getDb()): Promise<SignupTrendDay[]> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - (SIGNUP_TREND_DAYS - 1));
  // `createdAt` is a UTC `timestamp without time zone`: cast straight to a date. Going
  // through `at time zone` would make the day depend on the DB session TimeZone.
  const dayExpr = signupTrendDaySql();
  const rows = await db
    .select({
      day: sql<string>`${dayExpr}`,
      linked: sql<number>`count(*) filter (where ${usersTable.accountType} = 'user')`,
      verifiedGuests: sql<number>`count(*) filter (where ${VERIFIED_GUEST_SQL})`,
      unverifiedGuests: sql<number>`count(*) filter (where ${UNVERIFIED_GUEST_SQL})`,
    })
    .from(usersTable)
    .where(gte(usersTable.createdAt, since))
    .groupBy(dayExpr);
  return fillSignupTrend(rows, since, SIGNUP_TREND_DAYS);
}

/** One entry per UTC day from `since`, zero-filled where the query returned no row. */
export function fillSignupTrend(
  rows: { day: string; linked: unknown; verifiedGuests: unknown; unverifiedGuests: unknown }[],
  since: Date,
  days: number,
): SignupTrendDay[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(since.getTime() + i * 86_400_000);
    const day = date.toISOString().slice(0, 10);
    const row = byDay.get(day);
    return {
      day,
      linked: Number(row?.linked ?? 0),
      verifiedGuests: Number(row?.verifiedGuests ?? 0),
      unverifiedGuests: Number(row?.unverifiedGuests ?? 0),
    };
  });
}

/** Push-token locale + client-platform mix (broadcast targeting options and the dashboard). */
export async function getAudienceDistributions(
  platform?: ClientPlatform,
  db: AdminExecutor = getDb(),
) {
  const [localeDist, platformSessions] = await Promise.all([
    db
      .select({ label: pushTokensTable.locale, count: count() })
      .from(pushTokensTable)
      .where(sql`${pushTokensTable.locale} is not null and trim(${pushTokensTable.locale}) <> ''`)
      .groupBy(pushTokensTable.locale)
      .orderBy(desc(count()))
      .limit(12),
    db
      .select({
        platform: pushTokensTable.clientPlatform,
        count: sql<number>`count(distinct ${pushTokensTable.userId})`,
      })
      .from(pushTokensTable)
      .where(
        whereAll([
          sql`${pushTokensTable.clientPlatform} is not null`,
          platform ? eq(pushTokensTable.clientPlatform, platform) : undefined,
        ]),
      )
      .groupBy(pushTokensTable.clientPlatform),
  ]);
  return {
    localeDist: localeDist.map((r) => ({ label: r.label ?? "unknown", count: r.count })),
    platformSessions: platformSessions.map((r) => ({
      platform: r.platform ?? "unknown",
      count: Number(r.count ?? 0),
    })),
  };
}

/**
 * Munib executive dashboard KPIs — chart-friendly shape for the dashboard page.
 */
export async function getDashboardMetrics(range: DashboardMetricsFilters = {}) {
  const db = getDb();
  const since7d = daysAgo(7);
  const since30d = daysAgo(30);
  const hasRange = Boolean(range.from || range.to);

  const [
    userAgg,
    pendingReports,
    feedbackAgg,
    broadcastAgg,
    versionRows,
    audience,
    signupsByProvider,
    sessionActivity,
    signupTrend,
  ] = await Promise.all([
    buildUserTotalsQuery(db, range),
    db
      .select({ count: count() })
      .from(contentReportsTable)
      .where(inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES])),
    db
      .select({
        last7d: sql<number>`count(*) filter (where ${appFeedbackTable.createdAt} >= ${since7d})`,
        last30d: sql<number>`count(*) filter (where ${appFeedbackTable.createdAt} >= ${since30d})`,
      })
      .from(appFeedbackTable),
    db
      .select({
        open: sql<number>`count(*) filter (where ${adminBroadcastsTable.status} in ('pending', 'scheduled'))`,
        processing: sql<number>`count(*) filter (where ${adminBroadcastsTable.status} = 'processing')`,
      })
      .from(adminBroadcastsTable),
    db
      .select({ count: count() })
      .from(appVersionsTable)
      .where(inArray(appVersionsTable.platform, [...APP_VERSION_PLATFORMS])),
    getAudienceDistributions(range.platform, db),
    db
      .select({ provider: usersTable.provider, count: count() })
      .from(usersTable)
      .where(and(LINKED_USER_SQL, sql`${usersTable.provider} is not null`))
      .groupBy(usersTable.provider),
    // Active people only: a crawler's single session must not count as a daily user.
    db
      .select({
        dau: sql<number>`count(distinct ${authSessionsTable.userId}) filter (where ${AUTH_SESSION_LAST_ACTIVE_SQL} >= ${daysAgo(1)})`,
        wau: sql<number>`count(distinct ${authSessionsTable.userId}) filter (where ${AUTH_SESSION_LAST_ACTIVE_SQL} >= ${since7d})`,
        mau: sql<number>`count(distinct ${authSessionsTable.userId}) filter (where ${AUTH_SESSION_LAST_ACTIVE_SQL} >= ${since30d})`,
      })
      .from(authSessionsTable)
      .innerJoin(usersTable, eq(usersTable.id, authSessionsTable.userId))
      .where(and(sql`${AUTH_SESSION_LAST_ACTIVE_SQL} >= ${since30d}`, COUNTED_USER_SQL)),
    getSignupTrend(db),
  ]);

  const [users] = userAgg;
  const [reports] = pendingReports;
  const [feedback] = feedbackAgg;
  const [broadcasts] = broadcastAgg;
  const [versions] = versionRows;
  const [sessions] = sessionActivity;

  const periodSignups = hasRange ? Number(users?.inPeriod ?? 0) : undefined;
  let periodActiveUsers: number | undefined;
  if (hasRange) {
    const [activeRow] = await db
      .select({ count: sql<number>`count(distinct ${authSessionsTable.userId})` })
      .from(authSessionsTable)
      .innerJoin(usersTable, eq(usersTable.id, authSessionsTable.userId))
      // Signed in OR refreshed inside the range (only the latest refresh is stored).
      .where(
        and(
          or(
            dateRangeOn(authSessionsTable.createdAt, range.from, range.to),
            dateRangeOn(authSessionsTable.rotatedAt, range.from, range.to),
          ),
          COUNTED_USER_SQL,
        ),
      );
    periodActiveUsers = Number(activeRow?.count ?? 0);
  }

  return {
    /** Every `users` row, crawler guests included — all time. */
    rawUserRows: Number(users?.total ?? 0),
    /** Linked accounts + verified guests — all time, not affected by the period filter. */
    totalUsers: Number(users?.people ?? 0),
    guestUsers: Number(users?.verifiedGuests ?? 0),
    unverifiedGuests: Number(users?.unverifiedGuests ?? 0),
    linkedUsers: Number(users?.linked ?? 0),
    signups7d: Number(users?.signups7d ?? 0),
    signups30d: Number(users?.signups30d ?? 0),
    pendingContentReports: reports?.count ?? 0,
    feedback7d: Number(feedback?.last7d ?? 0),
    feedback30d: Number(feedback?.last30d ?? 0),
    openBroadcasts: Number(broadcasts?.open ?? 0),
    processingBroadcasts: Number(broadcasts?.processing ?? 0),
    /** Supported platforms with a version-gate row, out of {@link APP_VERSION_PLATFORMS}. */
    gatedPlatforms: versions?.count ?? 0,
    supportedPlatforms: APP_VERSION_PLATFORMS.length,
    dau: Number(sessions?.dau ?? 0),
    wau: Number(sessions?.wau ?? 0),
    mau: Number(sessions?.mau ?? 0),
    localeDist: audience.localeDist,
    platformSessions: audience.platformSessions,
    signupsByProvider: signupsByProvider.map((r) => ({
      provider: r.provider ?? "unknown",
      count: r.count,
    })),
    signupTrend,
    periodSignups,
    periodActiveUsers,
  };
}

export async function getAppVersions() {
  const db = getDb();
  return db.select().from(appVersionsTable).orderBy(appVersionsTable.platform);
}

export async function getNotificationStats() {
  const db = getDb();
  const [pushTotal, pushByPlatform, openBroadcasts] = await Promise.all([
    db.select({ count: count() }).from(pushTokensTable),
    db
      .select({ platform: pushTokensTable.platform, count: count() })
      .from(pushTokensTable)
      .groupBy(pushTokensTable.platform),
    db
      .select({ count: count() })
      .from(adminBroadcastsTable)
      .where(inArray(adminBroadcastsTable.status, ["pending", "scheduled", "processing"])),
  ]);

  return {
    pushTotal: pushTotal[0]?.count ?? 0,
    pushByPlatform,
    openBroadcasts: openBroadcasts[0]?.count ?? 0,
  };
}

/**
 * Sign-ins and new accounts for the Auth & abuse page over the selected period
 * (default: the last 7 UTC days; see `resolveAbuseWindow`). New accounts are
 * split by quality so crawler pressure — unverified guests — stands apart from
 * people. Days are UTC calendar days of the stored timestamps.
 */
export async function getAuthAbuseStats(filters: AuthAbuseFilters = {}, now: Date = new Date()) {
  const db = getDb();
  const window = resolveAbuseWindow(filters, now);
  const sessionDay = sql`to_char(${authSessionsTable.createdAt}, 'YYYY-MM-DD')`;
  const userDay = sql`to_char(${usersTable.createdAt}, 'YYYY-MM-DD')`;
  const signupCounts = {
    linked: sql<number>`count(*) filter (where ${usersTable.accountType} = 'user')`,
    verifiedGuests: sql<number>`count(*) filter (where ${VERIFIED_GUEST_SQL})`,
    unverifiedGuests: sql<number>`count(*) filter (where ${UNVERIFIED_GUEST_SQL})`,
  };
  const [sessionTotal, sessionRows, signupTotals, signupRows] = await Promise.all([
    db
      .select({ count: count() })
      .from(authSessionsTable)
      .where(dateRangeOn(authSessionsTable.createdAt, window.from, window.to)),
    db
      .select({ day: sql<string>`${sessionDay}`, count: count() })
      .from(authSessionsTable)
      .where(dateRangeOn(authSessionsTable.createdAt, window.chartSince, window.to))
      .groupBy(sessionDay),
    db
      .select(signupCounts)
      .from(usersTable)
      .where(dateRangeOn(usersTable.createdAt, window.from, window.to)),
    db
      .select({ day: sql<string>`${userDay}`, ...signupCounts })
      .from(usersTable)
      .where(dateRangeOn(usersTable.createdAt, window.chartSince, window.to))
      .groupBy(userDay),
  ]);

  const totals = signupTotals[0];
  return {
    window,
    sessions: Number(sessionTotal[0]?.count ?? 0),
    sessionsByDay: fillDailyCounts(sessionRows, window.chartSince, window.chartDays),
    signups: {
      linked: Number(totals?.linked ?? 0),
      verifiedGuests: Number(totals?.verifiedGuests ?? 0),
      unverifiedGuests: Number(totals?.unverifiedGuests ?? 0),
    },
    signupsByDay: fillSignupTrend(signupRows, window.chartSince, window.chartDays),
  };
}

export async function getAbuseSignals() {
  const db = getDb();
  const since1d = daysAgo(1);
  const since7d = daysAgo(7);
  const [reports, feedback] = await Promise.all([
    db
      .select({
        last24h: sql<number>`count(*) filter (where ${contentReportsTable.createdAt} >= ${since1d})`,
        last7d: sql<number>`count(*) filter (where ${contentReportsTable.createdAt} >= ${since7d})`,
        pending: sql<number>`count(*) filter (where ${inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES])})`,
      })
      .from(contentReportsTable),
    db
      .select({
        last24h: sql<number>`count(*) filter (where ${appFeedbackTable.createdAt} >= ${since1d})`,
        last7d: sql<number>`count(*) filter (where ${appFeedbackTable.createdAt} >= ${since7d})`,
      })
      .from(appFeedbackTable),
  ]);

  return {
    reports24h: Number(reports[0]?.last24h ?? 0),
    reports7d: Number(reports[0]?.last7d ?? 0),
    pendingReports: Number(reports[0]?.pending ?? 0),
    feedback24h: Number(feedback[0]?.last24h ?? 0),
    feedback7d: Number(feedback[0]?.last7d ?? 0),
  };
}

/**
 * TypeORM `migrations` table (not Drizzle): how many ran and the newest one's
 * class name. Its `timestamp` column is the synthetic number in the class name
 * (e.g. `…1720000081000`), not when it ran, so no date is reported.
 */
export async function getMigrationJournalStatus(): Promise<{
  applied: number;
  latestName: string | null;
} | null> {
  const db = getDb();
  try {
    const result = await db.execute(
      sql`select count(*)::int as applied, (select name from migrations order by id desc limit 1) as latest_name from migrations`,
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      applied: Number(row.applied ?? 0),
      latestName: typeof row.latest_name === "string" ? row.latest_name : null,
    };
  } catch {
    return null;
  }
}

export async function getDashboardAlertSignals() {
  const db = getDb();
  const since1d = daysAgo(1);
  const since7d = daysAgo(7);
  const [reportRows, cronRows] = await Promise.all([
    db
      .select({
        last24h: sql<number>`count(*) filter (where ${contentReportsTable.createdAt} >= ${since1d})`,
        last7d: sql<number>`count(*) filter (where ${contentReportsTable.createdAt} >= ${since7d})`,
        pending: sql<number>`count(*) filter (where ${inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES])})`,
      })
      .from(contentReportsTable),
    db.select({ latest: sql<Date | null>`max(${cronRunsTable.startedAt})` }).from(cronRunsTable),
  ]);
  const latest = cronRows[0]?.latest ?? null;
  const latestCronRunAt = latest ? new Date(latest) : null;
  return {
    reports24h: Number(reportRows[0]?.last24h ?? 0),
    reports7d: Number(reportRows[0]?.last7d ?? 0),
    pendingReports: Number(reportRows[0]?.pending ?? 0),
    latestCronRunAt,
    cronAgeMs: latestCronRunAt ? Date.now() - latestCronRunAt.getTime() : null,
  };
}

/** Newest `cron_runs` row for one bucket (Platform cron health card), or null. */
/**
 * Latest run, and latest failed run, of every API cron job (`bucket_id`
 * `api:*`, D86) — one `distinct on` scan each over the `bucket_id` index.
 */
export async function getLatestApiCronRuns() {
  const select = (failedOnly: boolean) => sql`
    select distinct on (${cronRunsTable.bucketId})
           ${cronRunsTable.bucketId} as "bucketId",
           ${cronRunsTable.status} as status,
           ${cronRunsTable.startedAt} at time zone 'UTC' as "startedAt",
           ${cronRunsTable.durationMs} as "durationMs",
           ${cronRunsTable.errorMessage} as "errorMessage"
    from ${cronRunsTable}
    where ${cronRunsTable.bucketId} like 'api:%'
      ${failedOnly ? sql`and ${cronRunsTable.status} <> 'ok'` : sql``}
    order by ${cronRunsTable.bucketId}, ${cronRunsTable.startedAt} desc`;
  const [latest, failed] = await Promise.all([
    getDb().execute(select(false)),
    getDb().execute(select(true)),
  ]);
  const map = (rows: Record<string, unknown>[]): ApiCronRun[] =>
    rows.map((r) => ({
      bucketId: String(r.bucketId),
      status: String(r.status),
      startedAt: new Date(r.startedAt as string | Date),
      durationMs: r.durationMs == null ? null : Number(r.durationMs),
      errorMessage: r.errorMessage == null ? null : String(r.errorMessage),
    }));
  return {
    latest: map(latest.rows as Record<string, unknown>[]),
    lastErrors: map(failed.rows as Record<string, unknown>[]),
  };
}

export async function getLatestCronRun(bucketId: string) {
  const [row] = await getDb()
    .select({
      status: cronRunsTable.status,
      startedAt: cronRunsTable.startedAt,
      durationMs: cronRunsTable.durationMs,
      errorMessage: cronRunsTable.errorMessage,
    })
    .from(cronRunsTable)
    .where(eq(cronRunsTable.bucketId, bucketId))
    .orderBy(desc(cronRunsTable.startedAt))
    .limit(1);
  return row ?? null;
}
