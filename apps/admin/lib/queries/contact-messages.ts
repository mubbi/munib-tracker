import "server-only";
import {
  CONTACT_MESSAGE_STATUSES,
  type ContactMessageStatus,
  contactMessagesTable,
} from "@munib-tracker/db/schema";
import { and, asc, count, desc, eq, ilike, inArray, ne, or, type SQL, sql } from "drizzle-orm";
import { type AdminExecutor, getDb } from "../db";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  normalizeSearchTerm,
  whereAll,
} from "../query-conditions";

export type ContactMessageFilters = {
  status?: string;
  q?: string;
  from?: Date;
  to?: Date;
};

/** Text search: ILIKE on text columns; the uuid `id` only when `q` is a UUID. */
export function contactSearchCondition(q: string | undefined): SQL | undefined {
  const term = normalizeSearchTerm(q);
  if (!term) return undefined;
  const pattern = containsPattern(term);
  return or(
    ilike(contactMessagesTable.name, pattern),
    ilike(contactMessagesTable.email, pattern),
    ilike(contactMessagesTable.message, pattern),
    isUuid(term) ? eq(contactMessagesTable.id, term.toLowerCase()) : undefined,
  );
}

function contactWhere(filters: ContactMessageFilters): SQL | undefined {
  return whereAll([
    filters.status ? eq(contactMessagesTable.status, filters.status) : undefined,
    dateRangeOn(contactMessagesTable.createdAt, filters.from, filters.to),
    contactSearchCondition(filters.q),
  ]);
}

export async function listContactMessages(
  limit = 50,
  offset = 0,
  filters: ContactMessageFilters = {},
) {
  const db = getDb();
  const where = contactWhere(filters);
  return db
    .select({
      id: contactMessagesTable.id,
      name: contactMessagesTable.name,
      email: contactMessagesTable.email,
      message: contactMessagesTable.message,
      status: contactMessagesTable.status,
      adminNotes: contactMessagesTable.adminNotes,
      createdAt: contactMessagesTable.createdAt,
      updatedAt: contactMessagesTable.updatedAt,
    })
    .from(contactMessagesTable)
    .where(where)
    .orderBy(desc(contactMessagesTable.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function getContactMessage(id: string) {
  if (!isUuid(id)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(contactMessagesTable)
    .where(eq(contactMessagesTable.id, id))
    .limit(1);
  return row ?? null;
}

/** Rows per status, matching every filter except `status` itself (for status tabs). */
export async function getContactMessageStatusCounts(filters: ContactMessageFilters = {}) {
  const db = getDb();
  return db
    .select({ status: contactMessagesTable.status, count: count() })
    .from(contactMessagesTable)
    .where(contactWhere({ ...filters, status: undefined }))
    .groupBy(contactMessagesTable.status)
    .orderBy(desc(count()));
}

/**
 * Set a message's status / notes. Returns the previous status and notes (read
 * under a row lock when `db` is a transaction) for the audit trail, or null when
 * the message doesn't exist.
 */
export async function updateContactMessageTriage(
  id: string,
  input: { status: ContactMessageStatus; adminNotes?: string | null },
  db: AdminExecutor = getDb(),
): Promise<{ id: string; previousStatus: string; previousNotes: string | null } | null> {
  if (!isUuid(id)) return null;
  const [current] = await db
    .select({ status: contactMessagesTable.status, adminNotes: contactMessagesTable.adminNotes })
    .from(contactMessagesTable)
    .where(eq(contactMessagesTable.id, id))
    .for("update")
    .limit(1);
  if (!current) return null;
  const [row] = await db
    .update(contactMessagesTable)
    .set({
      status: input.status,
      adminNotes: input.adminNotes === undefined ? undefined : input.adminNotes,
      updatedAt: new Date(),
    })
    .where(eq(contactMessagesTable.id, id))
    .returning({ id: contactMessagesTable.id });
  return row
    ? { id: row.id, previousStatus: current.status, previousNotes: current.adminNotes }
    : null;
}

/** Contact statuses that still need a reply ("Save & next" walks these). */
export const OPEN_CONTACT_STATUSES = ["new"] as const;

/** The longest-waiting new message other than `excludeId` (oldest first). */
export async function getNextOpenContactMessageId(excludeId: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: contactMessagesTable.id })
    .from(contactMessagesTable)
    .where(
      and(
        inArray(contactMessagesTable.status, [...OPEN_CONTACT_STATUSES]),
        isUuid(excludeId) ? ne(contactMessagesTable.id, excludeId) : undefined,
      ),
    )
    .orderBy(asc(contactMessagesTable.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Other messages from the same sender address (case-insensitive), newest first
 * — context for a reply ("they wrote three times this week").
 */
export async function listOtherContactMessagesFrom(email: string, excludeId: string, limit = 10) {
  const db = getDb();
  return db
    .select({
      id: contactMessagesTable.id,
      status: contactMessagesTable.status,
      message: contactMessagesTable.message,
      createdAt: contactMessagesTable.createdAt,
    })
    .from(contactMessagesTable)
    .where(
      and(
        sql`lower(${contactMessagesTable.email}) = lower(${email})`,
        ne(contactMessagesTable.id, excludeId),
      ),
    )
    .orderBy(desc(contactMessagesTable.createdAt))
    .limit(limit);
}

export type { ContactMessageStatus };
export { CONTACT_MESSAGE_STATUSES };
