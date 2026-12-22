import { authSessionsTable, usersTable } from "@munib-tracker/db/schema";
import { and, gte, lte, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * Wrap a select-field expression that references another table (a correlated
 * subquery). In a single-table `select(...).from(t)` Drizzle strips the table
 * name from a field's *top-level* column references, so
 * `"auth_sessions"."userId" = "users"."id"` would render as `"userId" = "id"`
 * — silently comparing the subquery's table with itself. Nested SQL keeps its
 * qualifiers, so wrapping once is enough.
 */
export function selectField<T>(expr: SQL): SQL<T> {
  return sql<T>`${expr}`;
}

/** `accountType = 'user'` (includes closed accounts — prefer `LINKED_USER_SQL` from guest-quality). */
export const ACTIVE_USER_SQL = sql`${usersTable.accountType} = 'user'`;

export const GUEST_USER_SQL = sql`${usersTable.accountType} = 'guest'`;

/**
 * Last activity of a product auth session. The API rotates refresh tokens IN
 * PLACE (`rotatedAt` is bumped on every refresh), so `createdAt` is only the
 * original sign-in time — a daily user who signed in months ago would look
 * inactive. Use this, not `createdAt`, for "active within / inactive for" logic.
 */
export const AUTH_SESSION_LAST_ACTIVE_SQL = sql`coalesce(${authSessionsTable.rotatedAt}, ${authSessionsTable.createdAt})`;

export function whereAll(conditions: (SQL | undefined)[]): SQL | undefined {
  const valid = conditions.filter((c): c is SQL => c !== undefined);
  return valid.length > 0 ? and(...valid) : undefined;
}

export function dateRangeOn(column: PgColumn, from?: Date, to?: Date): SQL | undefined {
  return whereAll([from ? gte(column, from) : undefined, to ? lte(column, to) : undefined]);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True for a canonical UUID string. Product ids (`users.id`, reports, contact
 * messages, …) are Postgres `uuid` columns: binding free text to them fails the
 * whole query with 22P02 "invalid input syntax for type uuid", so callers only
 * add an `id = $q` predicate (or run a detail lookup) when this passes.
 */
export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

/** Longest search text sent to ILIKE — longer input is truncated, not rejected. */
export const MAX_SEARCH_LENGTH = 200;

/** Escape LIKE/ILIKE metacharacters (`\`, `%`, `_`) so they match literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** `%term%` pattern for a literal substring match (trimmed, length-capped, escaped). */
export function containsPattern(term: string): string {
  return `%${escapeLike(term.trim().slice(0, MAX_SEARCH_LENGTH))}%`;
}

/** Trimmed search text capped at {@link MAX_SEARCH_LENGTH}; `undefined` when empty. */
export function normalizeSearchTerm(raw: string | null | undefined): string | undefined {
  const value = raw?.trim().slice(0, MAX_SEARCH_LENGTH).trim();
  return value ? value : undefined;
}
