import "server-only";
import { syncRecordsTable } from "@munib-tracker/db/schema";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import {
  createPrefsSummarizer,
  createSessionSummarizer,
  PRACTICE_ENTITIES,
  type PracticePrefsStats,
  type PracticeSessionStats,
  type Summarizer,
} from "../quran-practice-stats";

/**
 * Qur'an practice (module 15): aggregates from the three synced practice blobs.
 * Only signed-in users sync, and each keeps their newest 30 session summaries.
 *
 * `sync_records.data` is a `text` column holding JSON (TypeORM `simple-json`;
 * Drizzle maps it with a JSON.parse custom type). SQL that needs JSON operators
 * casts with `::jsonb` — guarded, so only object-shaped text is cast. Blob pages select the raw text instead of the mapped
 * column so one malformed row is skipped by `unwrapBlob` rather than throwing
 * inside the driver mapping and failing the page. Prefs and sessions are streamed page by page (keyset on
 * id) through incremental summarizers (`quran-practice-stats.ts`), so memory is
 * bounded by one page; memorization maps can hold 6,236 records per user, so
 * they are summarised in SQL and never leave the database. The overview is
 * cached per instance for 5 minutes (`generatedAt` is when it was computed).
 */

export type MemorizationStats = {
  users: number;
  ayahsTracked: number;
  dueToday: number;
  needsRevision: number;
  /** Records at the top of the review ladder (30-day interval). */
  atTopOfLadder: number;
};

export type QuranPracticeOverview = {
  sessions: PracticeSessionStats;
  prefs: PracticePrefsStats;
  memorization: MemorizationStats;
  generatedAt: Date;
};

/** Rows per keyset page when streaming practice blobs through a summarizer. */
const BLOB_PAGE_SIZE = 500;

/**
 * Feed every live blob of `entity` to `summarizer`, one keyset page (by id) at a
 * time — memory stays bounded by a page instead of holding every user's blob.
 */
async function summarizeLiveBlobs<T>(entity: string, summarizer: Summarizer<T>): Promise<T> {
  const db = getDb();
  let cursor: string | null = null;
  for (;;) {
    const rows: { id: string; data: string }[] = await db
      .select({ id: syncRecordsTable.id, data: sql<string>`${syncRecordsTable.data}::text` })
      .from(syncRecordsTable)
      .where(
        and(
          eq(syncRecordsTable.entity, entity),
          isNull(syncRecordsTable.deletedAt),
          cursor ? gt(syncRecordsTable.id, cursor) : undefined,
        ),
      )
      .orderBy(asc(syncRecordsTable.id))
      .limit(BLOB_PAGE_SIZE);
    for (const row of rows) summarizer.add(row.data);
    const last = rows.at(-1);
    if (!last || rows.length < BLOB_PAGE_SIZE) return summarizer.result();
    cursor = last.id;
  }
}

/** `today` is a `YYYY-MM-DD` day; `nextReviewAt` (`n`) uses the same format. */
export async function memorizationStats(today: string): Promise<MemorizationStats> {
  const db = getDb();
  const result = await db.execute(sql`
    with maps as (
      -- A malformed row must not fail the whole page: only text that looks like a JSON
      -- object is cast (CASE fixes the evaluation order; pg_input_is_valid needs PG16+).
      select case
          when ${syncRecordsTable.data}::text ~ '^\\s*[{]' and ${syncRecordsTable.data}::text ~ '[}]\\s*$'
          then (${syncRecordsTable.data}::text)::jsonb -> 'value' -> 'records'
        end as records
      from ${syncRecordsTable}
      where ${syncRecordsTable.entity} = ${PRACTICE_ENTITIES.memorization}
        and ${syncRecordsTable.deletedAt} is null
    ),
    usable as (
      select records from maps where jsonb_typeof(records) = 'object'
    ),
    entries as (
      select e.value as r from usable, jsonb_each(usable.records) as e
    )
    select
      (select count(*) from usable where records <> '{}'::jsonb) as users,
      (select count(*) from entries) as ayahs_tracked,
      (select count(*) from entries where r ->> 'n' <= ${today}) as due_today,
      (select count(*) from entries where r ->> 's' = 'r') as needs_revision,
      (select count(*) from entries
        where (r ->> 'i') ~ '^[0-9]+$' and (r ->> 'i')::int >= 30) as at_top
  `);
  const row = (result.rows[0] ?? {}) as Record<string, unknown>;
  return {
    users: Number(row.users ?? 0),
    ayahsTracked: Number(row.ayahs_tracked ?? 0),
    dueToday: Number(row.due_today ?? 0),
    needsRevision: Number(row.needs_revision ?? 0),
    atTopOfLadder: Number(row.at_top ?? 0),
  };
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function loadQuranPracticeOverview(now: Date): Promise<QuranPracticeOverview> {
  // Sequential on purpose: the serverless pool has one connection anyway.
  const sessions = await summarizeLiveBlobs(
    PRACTICE_ENTITIES.sessions,
    createSessionSummarizer(now),
  );
  const prefs = await summarizeLiveBlobs(PRACTICE_ENTITIES.prefs, createPrefsSummarizer());
  // Users are spread across time zones; a UTC day is close enough for a backlog count.
  const memorization = await memorizationStats(utcDay(now));
  return { sessions, prefs, memorization, generatedAt: now };
}

/** Aggregates change slowly — reuse a computed overview per instance for 5 minutes. */
const OVERVIEW_TTL_MS = 5 * 60 * 1000;
let cachedOverview: QuranPracticeOverview | null = null;

export async function getQuranPracticeOverview(now = new Date()): Promise<QuranPracticeOverview> {
  if (cachedOverview && now.getTime() - cachedOverview.generatedAt.getTime() < OVERVIEW_TTL_MS) {
    return cachedOverview;
  }
  cachedOverview = await loadQuranPracticeOverview(now);
  return cachedOverview;
}
