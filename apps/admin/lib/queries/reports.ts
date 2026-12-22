import "server-only";
import {
  contentReportAttachmentsTable,
  contentReportsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import type { ContentReportStatus } from "@munib-tracker/shared/types/content-report";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  max,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type AdminExecutor, type AdminTx, getDb } from "../db";
import { cohortStart } from "../engagement-stats";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  normalizeSearchTerm,
  selectField,
  whereAll,
} from "../query-conditions";
import {
  BULK_TRIAGE_MAX,
  fillReportFlow,
  HOTSPOT_LIMIT,
  HOTSPOT_MIN_OPEN,
  parseContentKey,
  REPORT_FLOW_WEEKS,
  type ReportContentKey,
  toSeconds,
} from "../report-insights";

/** Content report statuses an admin still has to act on. */
export const OPEN_REPORT_STATUSES = ["pending", "in_review", "in_progress"] as const;

/** Virtual `status` filter value: every {@link OPEN_REPORT_STATUSES} report. */
export const OPEN_REPORTS_FILTER = "open";

/** Terminal statuses: reaching one stamps `resolvedAt` (once). */
const RESOLVED_REPORT_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled", "spam"]);

/**
 * `resolvedAt` for a status change: the first resolution time is kept (re-saving
 * notes on a resolved report must not move the "resolved on" date the reporter
 * sees), stamped on the first terminal status, cleared when the report reopens.
 * A JS Date (sent as UTC, `lib/db.ts`), not `now()`: cast to this
 * `timestamp without time zone` column, `now()` would follow the DB TimeZone.
 */
function resolvedAtFor(status: string, now: Date): SQL | null {
  return RESOLVED_REPORT_STATUSES.has(status)
    ? sql`coalesce(${contentReportsTable.resolvedAt}, ${now}::timestamp)`
    : null;
}

function reportStatusCondition(status: string | undefined): SQL | undefined {
  if (!status) return undefined;
  if (status === OPEN_REPORTS_FILTER) {
    return inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES]);
  }
  return eq(contentReportsTable.status, status);
}

export type ContentReportFilters = {
  status?: string;
  issueType?: string;
  userId?: string;
  /** `<kind>:<contentId>` (see `report-insights.ts`) — one piece of content. */
  contentKey?: string;
  q?: string;
  from?: Date;
  to?: Date;
  /** Match `q` against the reporter's email too (support + super_admin only). */
  includeUserIdentity?: boolean;
};

/** Text search: ILIKE on text columns; the uuid `id` only when `q` is a UUID. */
export function reportsSearchCondition(
  q: string | undefined,
  includeUserIdentity = false,
): SQL | undefined {
  const term = normalizeSearchTerm(q);
  if (!term) return undefined;
  const pattern = containsPattern(term);
  return or(
    ilike(contentReportsTable.description, pattern),
    ilike(contentReportsTable.userReference, pattern),
    includeUserIdentity ? ilike(usersTable.email, pattern) : undefined,
    isUuid(term) ? eq(contentReportsTable.id, term.toLowerCase()) : undefined,
  );
}

export function reportsWhere(filters: ContentReportFilters): SQL | undefined {
  return whereAll([
    reportStatusCondition(filters.status),
    filters.issueType ? eq(contentReportsTable.issueType, filters.issueType) : undefined,
    filters.userId
      ? isUuid(filters.userId)
        ? eq(contentReportsTable.userId, filters.userId)
        : sql`false`
      : undefined,
    filters.contentKey ? reportContentCondition(parseContentKey(filters.contentKey)) : undefined,
    dateRangeOn(contentReportsTable.createdAt, filters.from, filters.to),
    reportsSearchCondition(filters.q, filters.includeUserIdentity),
  ]);
}

const CONTENT_KIND_SQL = sql<string | null>`${contentReportsTable.content}->>'kind'`;
const CONTENT_ID_SQL = sql<string | null>`${contentReportsTable.content}->>'contentId'`;
const CONTENT_LOCALE_SQL = sql<string | null>`${contentReportsTable.content}->>'locale'`;
const CONTENT_TITLE_SQL = sql<string | null>`${contentReportsTable.content}->'snapshot'->>'title'`;

/** Reports about one piece of content; a malformed key matches nothing. */
export function reportContentCondition(key: ReportContentKey | undefined): SQL {
  if (!key) return sql`false`;
  return and(
    sql`${CONTENT_KIND_SQL} = ${key.kind}`,
    sql`${CONTENT_ID_SQL} = ${key.contentId}`,
  ) as SQL;
}

export async function listContentReports(
  limit = 50,
  offset = 0,
  filters: ContentReportFilters = {},
) {
  const db = getDb();
  const where = reportsWhere(filters);
  return db
    .select({
      id: contentReportsTable.id,
      userId: contentReportsTable.userId,
      userEmail: usersTable.email,
      status: contentReportsTable.status,
      issueType: contentReportsTable.issueType,
      description: contentReportsTable.description,
      contentKind: CONTENT_KIND_SQL,
      contentTitle: CONTENT_TITLE_SQL,
      appVersion: contentReportsTable.appVersion,
      platform: contentReportsTable.platform,
      createdAt: contentReportsTable.createdAt,
      updatedAt: contentReportsTable.updatedAt,
      resolvedAt: contentReportsTable.resolvedAt,
      repliedAt: contentReportsTable.repliedAt,
    })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(where)
    .orderBy(desc(contentReportsTable.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function countContentReports(filters: ContentReportFilters = {}): Promise<number> {
  const db = getDb();
  const where = reportsWhere(filters);
  const [row] = await db
    .select({ count: count() })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(where);
  return row?.count ?? 0;
}

export async function getContentReport(id: string) {
  if (!isUuid(id)) return null;
  const db = getDb();
  const [report] = await db
    .select({
      id: contentReportsTable.id,
      userId: contentReportsTable.userId,
      userEmail: usersTable.email,
      status: contentReportsTable.status,
      issueType: contentReportsTable.issueType,
      description: contentReportsTable.description,
      suggestedCorrection: contentReportsTable.suggestedCorrection,
      userReference: contentReportsTable.userReference,
      content: contentReportsTable.content,
      appVersion: contentReportsTable.appVersion,
      platform: contentReportsTable.platform,
      adminNotes: contentReportsTable.adminNotes,
      resolvedAt: contentReportsTable.resolvedAt,
      adminReply: contentReportsTable.adminReply,
      repliedAt: contentReportsTable.repliedAt,
      createdAt: contentReportsTable.createdAt,
      updatedAt: contentReportsTable.updatedAt,
      // Registered push devices of the reporter (for the reply's push option).
      pushDevices: selectField(
        sql<number>`(select count(*)::int from ${pushTokensTable} where ${pushTokensTable.userId} = ${contentReportsTable.userId})`,
      ),
    })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(eq(contentReportsTable.id, id))
    .limit(1);

  if (!report) return null;

  const attachments = await db
    .select()
    .from(contentReportAttachmentsTable)
    .where(eq(contentReportAttachmentsTable.reportId, id))
    .orderBy(desc(contentReportAttachmentsTable.createdAt));

  return { report, attachments };
}

/**
 * Set a report's status / notes. Returns the previous status and notes (read
 * under a row lock when `db` is a transaction) for the audit trail, or null when
 * the report doesn't exist.
 */
export async function updateContentReportStatus(
  id: string,
  input: { status: ContentReportStatus; adminNotes?: string | null },
  db: AdminExecutor = getDb(),
): Promise<{ id: string; previousStatus: string; previousNotes: string | null } | null> {
  if (!isUuid(id)) return null;
  const [current] = await db
    .select({ status: contentReportsTable.status, adminNotes: contentReportsTable.adminNotes })
    .from(contentReportsTable)
    .where(eq(contentReportsTable.id, id))
    .for("update")
    .limit(1);
  if (!current) return null;
  const now = new Date();
  const [row] = await db
    .update(contentReportsTable)
    .set({
      status: input.status,
      // undefined leaves the notes untouched (Drizzle skips undefined values).
      adminNotes: input.adminNotes,
      updatedAt: now,
      resolvedAt: resolvedAtFor(input.status, now),
    })
    .where(eq(contentReportsTable.id, id))
    .returning({ id: contentReportsTable.id });
  return row
    ? { id: row.id, previousStatus: current.status, previousNotes: current.adminNotes }
    : null;
}

/**
 * The longest-waiting open report other than `excludeId` — the "Save & next"
 * target (oldest first, so nothing at the back of the queue starves).
 */
export async function getNextOpenReportId(excludeId: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: contentReportsTable.id })
    .from(contentReportsTable)
    .where(
      and(
        inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES]),
        isUuid(excludeId) ? ne(contentReportsTable.id, excludeId) : undefined,
      ),
    )
    .orderBy(asc(contentReportsTable.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** Rows per status, matching every filter except `status` itself (for status tabs). */
export async function getContentReportStatusCounts(filters: ContentReportFilters = {}) {
  const db = getDb();
  return db
    .select({ status: contentReportsTable.status, count: count() })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(reportsWhere({ ...filters, status: undefined }))
    .groupBy(contentReportsTable.status)
    .orderBy(desc(count()));
}

const openStatusCondition = () => inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES]);

/** Top-N `{ key, count }` for one jsonb / text expression over the filtered reports. */
async function reportBreakdown(expr: SQL, where: SQL | undefined, limit = 12) {
  return getDb()
    .select({ key: sql<string | null>`${expr}`, count: count() })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(where)
    .groupBy(expr)
    .orderBy(desc(count()))
    .limit(limit);
}

/** Weekly counts (ISO Monday, UTC) of `column` since `since`, under `where`. */
async function weeklyCounts(
  column: typeof contentReportsTable.createdAt | typeof contentReportsTable.resolvedAt,
  where: SQL | undefined,
  since: Date,
) {
  // The column is UTC `timestamp without time zone`: truncate it directly.
  const week = sql<string>`to_char(date_trunc('week', ${column}), 'YYYY-MM-DD')`;
  return getDb()
    .select({ week, count: count() })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(and(where, gte(column, since)))
    .groupBy(week);
}

/**
 * Insights for `/reports`: content kind / locale / issue breakdowns of the
 * filtered reports, time to resolve completed ones (`resolvedAt − createdAt`;
 * `resolvedAt` is the first time a report reached a terminal status), and
 * opened vs resolved per week for the last {@link REPORT_FLOW_WEEKS} weeks.
 * The status filter applies to the breakdowns only; resolution time and the
 * weekly flow ignore it (and the flow ignores the date range: fixed window).
 */
export async function getReportInsights(filters: ContentReportFilters = {}, now = new Date()) {
  const where = reportsWhere(filters);
  const withoutStatus = reportsWhere({ ...filters, status: undefined });
  const flowWhere = reportsWhere({ ...filters, status: undefined, from: undefined, to: undefined });
  const since = cohortStart(now, REPORT_FLOW_WEEKS - 1);
  const resolveSeconds = sql`extract(epoch from (${contentReportsTable.resolvedAt} - ${contentReportsTable.createdAt}))`;
  const [kinds, locales, issues, resolution, opened, resolved] = await Promise.all([
    reportBreakdown(CONTENT_KIND_SQL, where),
    reportBreakdown(CONTENT_LOCALE_SQL, where),
    reportBreakdown(sql`${contentReportsTable.issueType}`, where),
    getDb()
      .select({
        completed: count(),
        median: sql<string | null>`percentile_cont(0.5) within group (order by ${resolveSeconds})`,
        p90: sql<string | null>`percentile_cont(0.9) within group (order by ${resolveSeconds})`,
      })
      .from(contentReportsTable)
      .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
      .where(
        and(
          withoutStatus,
          eq(contentReportsTable.status, "completed"),
          isNotNull(contentReportsTable.resolvedAt),
        ),
      ),
    weeklyCounts(contentReportsTable.createdAt, flowWhere, since),
    weeklyCounts(contentReportsTable.resolvedAt, flowWhere, since),
  ]);
  const r = resolution[0];
  return {
    kinds,
    locales,
    issues,
    resolution: {
      completed: Number(r?.completed ?? 0),
      medianSeconds: toSeconds(r?.median),
      p90Seconds: toSeconds(r?.p90),
    },
    flow: fillReportFlow(opened, resolved, since, REPORT_FLOW_WEEKS),
  };
}

export type ReportInsights = Awaited<ReturnType<typeof getReportInsights>>;

/**
 * Content with at least {@link HOTSPOT_MIN_OPEN} open reports (kind +
 * contentId), most reported first. Every filter but status / content applies.
 */
export async function listReportHotspots(filters: ContentReportFilters = {}) {
  const where = reportsWhere({ ...filters, status: undefined, contentKey: undefined });
  return getDb()
    .select({
      kind: sql<string>`${CONTENT_KIND_SQL}`,
      contentId: sql<string>`${CONTENT_ID_SQL}`,
      title: sql<string | null>`max(${CONTENT_TITLE_SQL})`,
      openCount: count(),
      newestAt: max(contentReportsTable.createdAt),
    })
    .from(contentReportsTable)
    .leftJoin(usersTable, eq(contentReportsTable.userId, usersTable.id))
    .where(
      and(
        where,
        openStatusCondition(),
        sql`${CONTENT_KIND_SQL} is not null`,
        sql`${CONTENT_ID_SQL} is not null`,
      ),
    )
    .groupBy(CONTENT_KIND_SQL, CONTENT_ID_SQL)
    .having(sql`count(*) >= ${sql.raw(String(HOTSPOT_MIN_OPEN))}`)
    .orderBy(desc(count()), desc(max(contentReportsTable.createdAt)))
    .limit(HOTSPOT_LIMIT);
}

export type ReportHotspot = Awaited<ReturnType<typeof listReportHotspots>>[number];

/**
 * Lock (FOR UPDATE) the open reports about one piece of content, oldest first,
 * at most {@link BULK_TRIAGE_MAX}. Call inside the bulk-triage transaction.
 */
export async function lockOpenReportsForContent(tx: AdminTx, key: ReportContentKey) {
  return tx
    .select({
      id: contentReportsTable.id,
      status: contentReportsTable.status,
      adminNotes: contentReportsTable.adminNotes,
    })
    .from(contentReportsTable)
    .where(and(openStatusCondition(), reportContentCondition(key)))
    .orderBy(asc(contentReportsTable.createdAt))
    .limit(BULK_TRIAGE_MAX)
    .for("update");
}

/**
 * Set `status` on the given (already locked) reports and append `note` to
 * their admin notes. `resolvedAt` follows the single-report rule: kept once
 * set, stamped on the first terminal status, cleared when reopened.
 */
export async function bulkSetReportStatus(
  tx: AdminTx,
  ids: readonly string[],
  input: { status: ContentReportStatus; note: string | null; notesMax: number },
) {
  if (ids.length === 0) return [];
  const now = new Date();
  return tx
    .update(contentReportsTable)
    .set({
      status: input.status,
      updatedAt: now,
      resolvedAt: resolvedAtFor(input.status, now),
      ...(input.note
        ? {
            // concat_ws is variadic "any": untyped params fail with 42P18, so cast them.
            adminNotes: sql`left(concat_ws(${"\n\n"}::text, nullif(${contentReportsTable.adminNotes}, ''), ${input.note}::text), ${input.notesMax}::int)`,
          }
        : {}),
    })
    .where(inArray(contentReportsTable.id, [...ids]))
    .returning({ id: contentReportsTable.id });
}
