import "server-only";
import {
  childProfilesTable,
  circleInvitesTable,
  circleMembersTable,
  circleNearbyRequestsTable,
  circleNearbySessionsTable,
  circleNudgesTable,
  circleOwnershipTransfersTable,
  circlesTable,
  dailySignalsTable,
  groupKhatmsTable,
  khatmPartsTable,
} from "@munib-tracker/db/schema";
import { sql } from "drizzle-orm";
import { bucketCircleSizes, countsByCircleType, utcDay } from "../circles-stats";
import { getDb } from "../db";

/**
 * Circles (module 16): aggregate health of family / partner / group-khatm
 * circles. Circles hold family members and children, so this module never
 * reads names, nicknames, intentions or per-circle rows — counts only.
 * Circle times are UTC `timestamp without time zone`; comparisons use JS Date
 * parameters. Cached per instance for 5 minutes.
 */

const DAY_MS = 86_400_000;
export const CIRCLE_TREND_DAYS = 30;
const OVERVIEW_TTL_MS = 5 * 60_000;

type Rows = Record<string, unknown>[];

async function rows(query: ReturnType<typeof sql>): Promise<Rows> {
  const result = await getDb().execute(query);
  return result.rows as Rows;
}

const n = (value: unknown) => Number(value ?? 0);

async function loadCirclesOverview(now: Date) {
  const since7d = new Date(now.getTime() - 7 * DAY_MS);
  const since30d = new Date(now.getTime() - 30 * DAY_MS);
  const trendSince = new Date(now);
  trendSince.setUTCHours(0, 0, 0, 0);
  trendSince.setUTCDate(trendSince.getUTCDate() - (CIRCLE_TREND_DAYS - 1));
  // Text-day windows include today: 7 days = today and the 6 before it.
  const day7 = utcDay(new Date(now.getTime() - 6 * DAY_MS));
  const day14 = utcDay(new Date(now.getTime() - 13 * DAY_MS));

  const c = circlesTable;
  const m = circleMembersTable;
  const live = sql`${c.deletedAt} is null`;

  const [
    byType,
    totals,
    trend,
    members,
    sizes,
    signals,
    invites,
    khatms,
    khatmParts,
    nudges,
    nudgeTrend,
    nearby,
    nearbyRequests,
    children,
    transfers,
  ] = await Promise.all([
    rows(sql`select ${c.type} as type, count(*)::int as count from ${c} where ${live} group by 1`),
    rows(sql`
      select count(*) filter (where ${live})::int as active,
             count(*) filter (where ${c.createdAt} >= ${since30d})::int as "created30d",
             count(*) filter (where ${c.deletedAt} >= ${since30d})::int as "deleted30d"
      from ${c}`),
    rows(sql`
      select to_char(${c.createdAt}::date, 'YYYY-MM-DD') as day, ${c.type} as type, count(*)::int as count
      from ${c} where ${c.createdAt} >= ${trendSince} group by 1, 2`),
    rows(sql`
      select count(*) filter (where ${m.memberKind} = 'user')::int as "userMembers",
             count(*) filter (where ${m.memberKind} = 'child')::int as "childMembers",
             count(distinct ${m.memberId}) filter (where ${m.memberKind} = 'user')::int as people,
             count(*) filter (where ${m.memberKind} = 'user'
               and coalesce((${m.shareScope} ->> 'paused')::boolean, false))::int as paused,
             count(*) filter (where ${m.joinedAt} >= ${since30d})::int as "joined30d"
      from ${m} join ${c} on ${c.id} = ${m.circleId}
      where ${live} and ${m.leftAt} is null`),
    rows(sql`
      select members, count(*)::int as circles from (
        select ${c.id}, count(${m.memberId})::int as members
        from ${c} left join ${m} on ${m.circleId} = ${c.id} and ${m.leftAt} is null
        where ${live} group by ${c.id}
      ) t group by members`),
    rows(sql`
      select count(distinct ${dailySignalsTable.circleId})::int as circles,
             count(distinct ${dailySignalsTable.memberId})::int as members,
             count(*)::int as signals
      from ${dailySignalsTable} where ${dailySignalsTable.date} >= ${day7}`),
    rows(sql`
      select count(*)::int as created,
             coalesce(sum(${circleInvitesTable.uses}), 0)::int as uses,
             count(*) filter (where ${circleInvitesTable.uses} > 0)::int as redeemed,
             count(*) filter (where ${circleInvitesTable.revokedAt} is not null)::int as revoked
      from ${circleInvitesTable} where ${circleInvitesTable.createdAt} >= ${since30d}`),
    rows(sql`
      select count(*) filter (where ${groupKhatmsTable.status} = 'active')::int as active,
             count(*) filter (where ${groupKhatmsTable.status} = 'completed')::int as completed,
             count(*) filter (where ${groupKhatmsTable.completedAt} >= ${since30d})::int as "completed30d",
             avg(extract(epoch from (${groupKhatmsTable.completedAt} - ${groupKhatmsTable.createdAt})) / 86400)
               filter (where ${groupKhatmsTable.completedAt} is not null) as "avgDaysToComplete",
             coalesce(sum(${groupKhatmsTable.round} - 1), 0)::int as "extraRounds"
      from ${groupKhatmsTable}`),
    rows(sql`
      select count(*)::int as total,
             count(*) filter (where ${khatmPartsTable.status} = 'done')::int as done,
             count(*) filter (where ${khatmPartsTable.status} = 'open')::int as unclaimed
      from ${khatmPartsTable} join ${groupKhatmsTable} on ${groupKhatmsTable.id} = ${khatmPartsTable.khatmId}
      where ${groupKhatmsTable.status} = 'active'`),
    rows(sql`
      select ${circleNudgesTable.kind} as kind, count(*)::int as count
      from ${circleNudgesTable} where ${circleNudgesTable.createdAt} >= ${since7d} group by 1`),
    rows(sql`
      select ${circleNudgesTable.day} as day, count(*)::int as count
      from ${circleNudgesTable} where ${circleNudgesTable.day} >= ${day14} group by 1`),
    rows(sql`
      select count(*)::int as created,
             count(*) filter (where ${circleNearbySessionsTable.consumedAt} is not null)::int as consumed
      from ${circleNearbySessionsTable} where ${circleNearbySessionsTable.createdAt} >= ${since30d}`),
    rows(sql`
      select ${circleNearbyRequestsTable.status} as status, count(*)::int as count
      from ${circleNearbyRequestsTable} where ${circleNearbyRequestsTable.createdAt} >= ${since30d}
      group by 1`),
    rows(sql`
      select count(*)::int as total,
             count(*) filter (where ${childProfilesTable.linkedDeviceAt} is not null)::int as "linkedDevices",
             count(*) filter (where ${childProfilesTable.graduationUnlocked})::int as graduated,
             count(*) filter (where ${childProfilesTable.createdAt} >= ${since30d})::int as "created30d"
      from ${childProfilesTable}`),
    rows(sql`
      select count(*) filter (where ${circleOwnershipTransfersTable.status} = 'pending'
               and ${circleOwnershipTransfersTable.expiresAt} > ${now})::int as pending,
             count(*) filter (where ${circleOwnershipTransfersTable.createdAt} >= ${since30d})::int as "created30d"
      from ${circleOwnershipTransfersTable}`),
  ]);

  const t = totals[0] ?? {};
  const mem = members[0] ?? {};
  const k = khatms[0] ?? {};
  const parts = khatmParts[0] ?? {};
  const nb = nearby[0] ?? {};
  const kids = children[0] ?? {};
  const inv = invites[0] ?? {};
  const sig = signals[0] ?? {};
  const trendByKey = new Map(trend.map((r) => [`${r.day}|${r.type}`, n(r.count)]));
  const nudgeByDay = new Map(nudgeTrend.map((r) => [String(r.day), n(r.count)]));
  const avgDays = k.avgDaysToComplete;

  return {
    byType: countsByCircleType(byType.map((r) => ({ type: String(r.type), count: r.count }))),
    active: n(t.active),
    created30d: n(t.created30d),
    deleted30d: n(t.deleted30d),
    trend: Array.from({ length: CIRCLE_TREND_DAYS }, (_, i) => {
      const day = utcDay(new Date(trendSince.getTime() + i * DAY_MS));
      return {
        day,
        family: trendByKey.get(`${day}|family`) ?? 0,
        partner: trendByKey.get(`${day}|partner`) ?? 0,
        khatm_group: trendByKey.get(`${day}|khatm_group`) ?? 0,
      };
    }),
    members: {
      userMembers: n(mem.userMembers),
      childMembers: n(mem.childMembers),
      people: n(mem.people),
      paused: n(mem.paused),
      joined30d: n(mem.joined30d),
    },
    sizes: bucketCircleSizes(sizes.map((r) => ({ members: r.members, circles: r.circles }))),
    signals7d: { circles: n(sig.circles), members: n(sig.members), signals: n(sig.signals) },
    invites30d: {
      created: n(inv.created),
      uses: n(inv.uses),
      redeemed: n(inv.redeemed),
      revoked: n(inv.revoked),
    },
    khatms: {
      active: n(k.active),
      completed: n(k.completed),
      completed30d: n(k.completed30d),
      avgDaysToComplete: avgDays == null ? null : Number(avgDays),
      extraRounds: n(k.extraRounds),
      partsTotal: n(parts.total),
      partsDone: n(parts.done),
      partsUnclaimed: n(parts.unclaimed),
    },
    nudges7d: nudges.map((r) => ({ kind: String(r.kind), count: n(r.count) })),
    nudgeTrend: Array.from({ length: 14 }, (_, i) => {
      const day = utcDay(new Date(now.getTime() - (13 - i) * DAY_MS));
      return nudgeByDay.get(day) ?? 0;
    }),
    nearby30d: {
      sessions: n(nb.created),
      consumed: n(nb.consumed),
      requests: nearbyRequests.map((r) => ({ status: String(r.status), count: n(r.count) })),
    },
    children: {
      total: n(kids.total),
      linkedDevices: n(kids.linkedDevices),
      graduated: n(kids.graduated),
      created30d: n(kids.created30d),
    },
    transfers: { pending: n(transfers[0]?.pending), created30d: n(transfers[0]?.created30d) },
  };
}

export type CirclesOverview = Awaited<ReturnType<typeof loadCirclesOverview>> & {
  generatedAt: Date;
};

let cached: CirclesOverview | null = null;

export async function getCirclesOverview(now = new Date()): Promise<CirclesOverview> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < OVERVIEW_TTL_MS) return cached;
  cached = { ...(await loadCirclesOverview(now)), generatedAt: now };
  return cached;
}
