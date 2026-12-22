import "server-only";
import {
  liveActivityPushJobsTable,
  liveActivityPushTokensTable,
  pushTokensTable,
  surfacePushJobsTable,
  surfacePushRegistrationsTable,
} from "@munib-tracker/db/schema";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import {
  ERROR_BRACKET_PATTERN,
  ERROR_BRACKET_REPLACEMENT,
  ERROR_NORMALIZE_PATTERN,
  ERROR_SNIPPET_LENGTH,
  fillDailyOutcomes,
  OVERDUE_AFTER_MS,
  type PipelineCounts,
  STUCK_AFTER_MS,
} from "../delivery-health";

/**
 * Push delivery (module 17): queue health for the two scheduled-push
 * pipelines the API runs — ActivityKit Live Activity updates
 * (`live_activity_push_jobs`) and surface pushes for Android Live Updates /
 * Web Push (`surface_push_jobs`) — plus the device registrations behind them
 * and the broadcast push tokens. Read-only; job times are UTC
 * `timestamp without time zone`, so comparisons use JS Date parameters
 * (never `now()`, which would depend on the DB session TimeZone).
 */

const DAY_MS = 86_400_000;
export const OUTCOME_DAYS = 14;

type JobTable = typeof liveActivityPushJobsTable | typeof surfacePushJobsTable;
type Rows = Record<string, unknown>[];

async function rows(query: ReturnType<typeof sql>): Promise<Rows> {
  const result = await getDb().execute(query);
  return result.rows as Rows;
}

export type PipelineStats = PipelineCounts & {
  cancelled24h: number;
  avgAttempts: number | null;
  oldestOverdueAt: Date | null;
  daily: { day: string; delivered: number; failed: number }[];
  topErrors: { error: string; count: number; lastSeenAt: Date | null }[];
};

async function pipelineStats(t: JobTable, now: Date): Promise<PipelineStats> {
  const overdueBefore = new Date(now.getTime() - OVERDUE_AFTER_MS);
  const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);
  const since24h = new Date(now.getTime() - DAY_MS);
  const since7d = new Date(now.getTime() - 7 * DAY_MS);
  const outcomeSince = new Date(now);
  outcomeSince.setUTCHours(0, 0, 0, 0);
  outcomeSince.setUTCDate(outcomeSince.getUTCDate() - (OUTCOME_DAYS - 1));
  const finishedAt = sql`coalesce(${t.deliveredAt}, ${t.updatedAt})`;

  const [counts, daily, errors] = await Promise.all([
    rows(sql`
      select
        count(*) filter (where ${t.status} = 'pending')::int as pending,
        count(*) filter (where ${t.status} = 'pending' and ${t.executeAt} < ${overdueBefore})::int as overdue,
        count(*) filter (where ${t.status} = 'processing' and ${t.updatedAt} < ${stuckBefore})::int as stuck,
        count(*) filter (where ${t.status} = 'delivered' and ${t.deliveredAt} >= ${since24h})::int as "delivered24h",
        count(*) filter (where ${t.status} = 'failed' and ${t.updatedAt} >= ${since24h})::int as "failed24h",
        count(*) filter (where ${t.status} = 'cancelled' and ${t.updatedAt} >= ${since24h})::int as "cancelled24h",
        avg(${t.attempts}) filter (where ${t.status} = 'delivered' and ${t.deliveredAt} >= ${since24h}) as "avgAttempts",
        min(${t.executeAt}) filter (where ${t.status} = 'pending' and ${t.executeAt} < ${overdueBefore}) at time zone 'UTC' as "oldestOverdueAt"
      from ${t}`),
    rows(sql`
      select to_char(${finishedAt}::date, 'YYYY-MM-DD') as day,
             count(*) filter (where ${t.status} = 'delivered')::int as delivered,
             count(*) filter (where ${t.status} = 'failed')::int as failed
      from ${t}
      where ${t.status} in ('delivered', 'failed') and ${finishedAt} >= ${outcomeSince}
      group by 1`),
    rows(sql`
      select left(
               regexp_replace(
                 regexp_replace(${t.lastError}, ${ERROR_BRACKET_PATTERN}, ${ERROR_BRACKET_REPLACEMENT}, 'g'),
                 ${ERROR_NORMALIZE_PATTERN}, '#', 'g'),
               ${ERROR_SNIPPET_LENGTH}) as error,
             count(*)::int as count,
             max(${t.updatedAt}) at time zone 'UTC' as "lastSeenAt"
      from ${t}
      where ${t.lastError} is not null and ${t.updatedAt} >= ${since7d}
      group by 1
      order by 2 desc
      limit 8`),
  ]);
  const c = counts[0] ?? {};
  const avg = c.avgAttempts;
  return {
    pending: Number(c.pending ?? 0),
    overdue: Number(c.overdue ?? 0),
    stuck: Number(c.stuck ?? 0),
    delivered24h: Number(c.delivered24h ?? 0),
    failed24h: Number(c.failed24h ?? 0),
    cancelled24h: Number(c.cancelled24h ?? 0),
    avgAttempts: avg == null ? null : Number(avg),
    oldestOverdueAt: c.oldestOverdueAt ? new Date(c.oldestOverdueAt as string | Date) : null,
    daily: fillDailyOutcomes(
      daily.map((r) => ({ day: String(r.day), delivered: r.delivered, failed: r.failed })),
      outcomeSince,
      OUTCOME_DAYS,
    ),
    topErrors: errors.map((r) => ({
      error: String(r.error ?? ""),
      count: Number(r.count ?? 0),
      lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt as string | Date) : null,
    })),
  };
}

export type Breakdown = { label: string; status: string; count: number };

async function registrations(now: Date) {
  const s = surfacePushRegistrationsTable;
  const la = liveActivityPushTokensTable;
  const p = pushTokensTable;
  const since24h = new Date(now.getTime() - DAY_MS);
  const [surface, liveActivity, pushTokens, surfaceChannels] = await Promise.all([
    rows(sql`
      select ${s.channel} as label, ${s.status} as status, count(*)::int as count
      from ${s} group by 1, 2 order by 1, 3 desc`),
    rows(sql`
      select ${la.apnsEnvironment} as label, ${la.status} as status, count(*)::int as count
      from ${la} group by 1, 2 order by 1, 3 desc`),
    rows(sql`
      select coalesce(${p.clientPlatform}, 'unknown') as label,
             count(*)::int as tokens,
             count(distinct ${p.userId})::int as people
      from ${p} group by 1 order by 2 desc`),
    rows(sql`
      select ${surfacePushJobsTable.channel} as label,
             count(*) filter (where ${surfacePushJobsTable.status} = 'delivered'
               and ${surfacePushJobsTable.deliveredAt} >= ${since24h})::int as delivered,
             count(*) filter (where ${surfacePushJobsTable.status} = 'failed'
               and ${surfacePushJobsTable.updatedAt} >= ${since24h})::int as failed,
             count(*) filter (where ${surfacePushJobsTable.status} = 'pending')::int as pending
      from ${surfacePushJobsTable} group by 1 order by 1`),
  ]);
  const breakdown = (r: Rows): Breakdown[] =>
    r.map((x) => ({
      label: String(x.label),
      status: String(x.status),
      count: Number(x.count ?? 0),
    }));
  return {
    surface: breakdown(surface),
    liveActivity: breakdown(liveActivity),
    pushTokens: pushTokens.map((x) => ({
      label: String(x.label),
      tokens: Number(x.tokens ?? 0),
      people: Number(x.people ?? 0),
    })),
    surfaceChannels: surfaceChannels.map((x) => ({
      label: String(x.label),
      delivered: Number(x.delivered ?? 0),
      failed: Number(x.failed ?? 0),
      pending: Number(x.pending ?? 0),
    })),
  };
}

export type DeliveryOverview = {
  liveActivity: PipelineStats;
  surface: PipelineStats;
  registrations: Awaited<ReturnType<typeof registrations>>;
  generatedAt: Date;
};

const OVERVIEW_TTL_MS = 60_000;
let cached: DeliveryOverview | null = null;

export async function getDeliveryOverview(now = new Date()): Promise<DeliveryOverview> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < OVERVIEW_TTL_MS) return cached;
  const [liveActivity, surface, regs] = await Promise.all([
    pipelineStats(liveActivityPushJobsTable, now),
    pipelineStats(surfacePushJobsTable, now),
    registrations(now),
  ]);
  cached = { liveActivity, surface, registrations: regs, generatedAt: now };
  return cached;
}

/** Cheap counts for the sidebar / dashboard "Needs attention" queue. */
export async function getDeliveryAttention(now = new Date()) {
  const overdueBefore = new Date(now.getTime() - OVERDUE_AFTER_MS);
  const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);
  const count = (t: JobTable) => sql`(
    select count(*) from ${t}
    where (${t.status} = 'pending' and ${t.executeAt} < ${overdueBefore})
       or (${t.status} = 'processing' and ${t.updatedAt} < ${stuckBefore})
  )`;
  const [row] = await rows(
    sql`select (${count(liveActivityPushJobsTable)} + ${count(surfacePushJobsTable)})::int as count`,
  );
  return Number(row?.count ?? 0);
}
