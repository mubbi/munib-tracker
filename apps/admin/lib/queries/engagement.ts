import "server-only";
import {
  authSessionsTable,
  deletedAccountsTable,
  syncRecordsTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import {
  buildCohorts,
  buildFeatureAdoption,
  type Cohort,
  cohortStart,
  FEATURE_GROUPS,
  type FeatureAdoption,
} from "../engagement-stats";
import { COUNTED_USER_SQL } from "../guest-quality";

/**
 * Engagement & churn (module 18). Aggregates only:
 * - feature adoption = distinct people with a live `sync_records` row per
 *   feature group (only signed-in / verified people sync, so every syncing
 *   user already counts as a person — no guest-quality join needed);
 * - weekly sign-up cohorts of counted people (linked + verified guests), with
 *   "still seen N days after sign-up" from their newest session activity;
 * - account closures from `deleted_accounts` (reason + optional free text the
 *   user typed when deleting — no user id is shown).
 * Cached per instance for 10 minutes: the adoption scan reads all of sync_records.
 */

const DAY_MS = 86_400_000;
export const COHORT_WEEKS = 12;
export const CLOSURE_WINDOW_DAYS = 90;
const OVERVIEW_TTL_MS = 10 * 60_000;

type Rows = Record<string, unknown>[];

async function rows(query: ReturnType<typeof sql>): Promise<Rows> {
  const result = await getDb().execute(query);
  return result.rows as Rows;
}

async function loadFeatureAdoption(now: Date) {
  const since30d = new Date(now.getTime() - 30 * DAY_MS);
  const whens = sql.join(
    FEATURE_GROUPS.flatMap((group) =>
      group.entities.map((entity) => sql`when ${entity} then ${group.key}`),
    ),
    sql` `,
  );
  const entities = sql.join(
    FEATURE_GROUPS.flatMap((g) => g.entities.map((e) => sql`${e}`)),
    sql`, `,
  );
  const [byFeature, totals] = await Promise.all([
    rows(sql`
      select feature as key,
             count(distinct uid)::int as users,
             count(distinct uid) filter (where recent)::int as "active30d"
      from (
        select case ${syncRecordsTable.entity} ${whens} end as feature,
               ${syncRecordsTable.userId} as uid,
               ${syncRecordsTable.serverUpdatedAt} >= ${since30d} as recent
        from ${syncRecordsTable}
        where ${syncRecordsTable.deletedAt} is null
          and ${syncRecordsTable.entity} in (${entities})
      ) t
      group by feature`),
    rows(sql`
      select count(distinct ${syncRecordsTable.userId})::int as people,
             count(distinct ${syncRecordsTable.userId})
               filter (where ${syncRecordsTable.serverUpdatedAt} >= ${since30d})::int as "active30d"
      from ${syncRecordsTable}
      where ${syncRecordsTable.deletedAt} is null`),
  ]);
  const syncingPeople = Number(totals[0]?.people ?? 0);
  return {
    syncingPeople,
    syncingActive30d: Number(totals[0]?.active30d ?? 0),
    features: buildFeatureAdoption(
      byFeature.map((r) => ({ key: String(r.key), users: r.users, active30d: r.active30d })),
      syncingPeople,
    ),
  };
}

async function loadCohorts(now: Date): Promise<Cohort[]> {
  const since = cohortStart(now, COHORT_WEEKS - 1);
  // `users.createdAt` / session times are UTC `timestamp without time zone`, so
  // date_trunc('week') yields the ISO Monday without touching the session TimeZone.
  const result = await rows(sql`
    select to_char(date_trunc('week', ${usersTable.createdAt}), 'YYYY-MM-DD') as week,
           count(*)::int as size,
           count(*) filter (where seen.last_seen >= ${usersTable.createdAt} + interval '1 day')::int as d1,
           count(*) filter (where seen.last_seen >= ${usersTable.createdAt} + interval '7 days')::int as d7,
           count(*) filter (where seen.last_seen >= ${usersTable.createdAt} + interval '30 days')::int as d30
    from ${usersTable}
    left join lateral (
      select max(coalesce(${authSessionsTable.rotatedAt}, ${authSessionsTable.createdAt})) as last_seen
      from ${authSessionsTable}
      where ${authSessionsTable.userId} = ${usersTable.id}
    ) seen on true
    where ${usersTable.createdAt} >= ${since} and ${COUNTED_USER_SQL}
    group by 1
    order by 1`);
  return buildCohorts(
    result.map((r) => ({ week: String(r.week), size: r.size, d1: r.d1, d7: r.d7, d30: r.d30 })),
    now,
  );
}

export type ClosureComment = { reason: string; details: string; deletedAt: Date };

async function loadClosures(now: Date) {
  const since = new Date(now.getTime() - CLOSURE_WINDOW_DAYS * DAY_MS);
  const since30d = new Date(now.getTime() - 30 * DAY_MS);
  const weeksSince = cohortStart(now, COHORT_WEEKS - 1);
  const t = deletedAccountsTable;
  const [totals, byReason, weekly, comments, signups] = await Promise.all([
    rows(sql`
      select count(*)::int as total,
             count(*) filter (where ${t.deletedAt} >= ${since30d})::int as "last30d",
             count(*) filter (where ${t.deletedAt} >= ${since})::int as "inWindow",
             percentile_cont(0.5) within group (
               order by extract(epoch from (${t.deletedAt} - ${t.accountCreatedAt})) / 86400
             ) filter (where ${t.accountCreatedAt} is not null and ${t.deletedAt} >= ${since}) as "medianAgeDays"
      from ${t}`),
    rows(sql`
      select ${t.primaryReason} as reason, count(*)::int as count
      from ${t}
      where ${t.deletedAt} >= ${since}
      group by 1
      order by 2 desc`),
    rows(sql`
      select to_char(date_trunc('week', ${t.deletedAt} at time zone 'UTC'), 'YYYY-MM-DD') as week,
             count(*)::int as count
      from ${t}
      where ${t.deletedAt} >= ${weeksSince}
      group by 1`),
    rows(sql`
      select ${t.primaryReason} as reason, ${t.details} as details, ${t.deletedAt} as "deletedAt"
      from ${t}
      where ${t.deletedAt} >= ${since} and length(trim(coalesce(${t.details}, ''))) > 0
      order by ${t.deletedAt} desc
      limit 15`),
    rows(sql`
      select count(*)::int as count
      from ${usersTable}
      where ${usersTable.createdAt} >= ${since30d} and ${COUNTED_USER_SQL}`),
  ]);
  const weeklyByWeek = new Map(weekly.map((r) => [String(r.week), Number(r.count ?? 0)]));
  const weeks = Array.from({ length: COHORT_WEEKS }, (_, i) => {
    const week = new Date(weeksSince.getTime() + i * 7 * DAY_MS).toISOString().slice(0, 10);
    return { week, count: weeklyByWeek.get(week) ?? 0 };
  });
  const median = totals[0]?.medianAgeDays;
  return {
    total: Number(totals[0]?.total ?? 0),
    last30d: Number(totals[0]?.last30d ?? 0),
    inWindow: Number(totals[0]?.inWindow ?? 0),
    medianAgeDays: median == null ? null : Number(median),
    newPeople30d: Number(signups[0]?.count ?? 0),
    byReason: byReason.map((r) => ({ reason: String(r.reason), count: Number(r.count ?? 0) })),
    weekly: weeks,
    comments: comments.map(
      (r): ClosureComment => ({
        reason: String(r.reason),
        details: String(r.details ?? ""),
        deletedAt: new Date(r.deletedAt as string | Date),
      }),
    ),
  };
}

export type EngagementOverview = {
  adoption: Awaited<ReturnType<typeof loadFeatureAdoption>>;
  cohorts: Cohort[];
  closures: Awaited<ReturnType<typeof loadClosures>>;
  generatedAt: Date;
};

export type { FeatureAdoption };

let cached: EngagementOverview | null = null;

export async function getEngagementOverview(now = new Date()): Promise<EngagementOverview> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < OVERVIEW_TTL_MS) return cached;
  const [adoption, cohorts, closures] = await Promise.all([
    loadFeatureAdoption(now),
    loadCohorts(now),
    loadClosures(now),
  ]);
  cached = { adoption, cohorts, closures, generatedAt: now };
  return cached;
}
