import "server-only";
import {
  CONTACT_MESSAGE_STATUSES,
  type ContactMessageStatus,
  contactMessagesTable,
} from "@munib-tracker/db/schema";
import { count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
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

export async function getContactMessageStatusCounts() {
  const db = getDb();
  return db
    .select({ status: contactMessagesTable.status, count: count() })
    .from(contactMessagesTable)
    .groupBy(contactMessagesTable.status)
    .orderBy(desc(count()));
}

export async function updateContactMessageTriage(
  id: string,
  input: { status: ContactMessageStatus; adminNotes?: string | null },
  db: AdminExecutor = getDb(),
) {
  if (!isUuid(id)) return null;
  const [row] = await db
    .update(contactMessagesTable)
    .set({
      status: input.status,
      adminNotes: input.adminNotes === undefined ? undefined : input.adminNotes,
      updatedAt: new Date(),
    })
    .where(eq(contactMessagesTable.id, id))
    .returning({ id: contactMessagesTable.id });
  return row ?? null;
}

export type { ContactMessageStatus };
export { CONTACT_MESSAGE_STATUSES };
