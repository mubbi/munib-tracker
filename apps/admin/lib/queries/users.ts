import "server-only";
import {
  authSessionsTable,
  inAppNotificationsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { AdminActionValidationError } from "../auth/action-guards";
import { getDb } from "../db";
import { hashDeviceId, isDeviceIdHash } from "../device-id";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  MAX_SEARCH_LENGTH,
  normalizeSearchTerm,
  whereAll,
} from "../query-conditions";

export type UserSearchFilters = {
  from?: Date;
  to?: Date;
  provider?: string;
  accountType?: "guest" | "user";
};

export async function requireUserExists(userId: string): Promise<void> {
  if (!isUuid(userId)) {
    throw new AdminActionValidationError("User not found", "not_found");
  }
  const db = getDb();
  const [row] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!row) {
    throw new AdminActionValidationError(`User ID ${userId} does not exist`, "not_found");
  }
}

export async function findUserIdsByDeviceId(deviceId: string): Promise<string[]> {
  const db = getDb();
  const trimmed = deviceId.trim().slice(0, MAX_SEARCH_LENGTH);
  const [fromUsers, fromPush] = await Promise.all([
    db.select({ id: usersTable.id }).from(usersTable).where(deviceIdMatch(trimmed)),
    db
      .selectDistinct({ userId: pushTokensTable.userId })
      .from(pushTokensTable)
      .where(pushTokenDeviceIdMatch(trimmed)),
  ]);
  const ids = new Set<string>();
  for (const row of fromUsers) ids.add(row.id);
  for (const row of fromPush) {
    if (row.userId) ids.add(row.userId);
  }
  return [...ids];
}

export async function getUserDetail(userId: string) {
  // Malformed ids are a 404, not a uuid cast error from Postgres.
  if (!isUuid(userId)) return null;
  const db = getDb();
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) return null;

  const [sessions, pushTokens, notifications] = await Promise.all([
    db
      .select({
        id: authSessionsTable.id,
        createdAt: authSessionsTable.createdAt,
        refreshExpiresAt: authSessionsTable.refreshExpiresAt,
      })
      .from(authSessionsTable)
      .where(eq(authSessionsTable.userId, userId))
      .orderBy(desc(authSessionsTable.createdAt)),
    db.select().from(pushTokensTable).where(eq(pushTokensTable.userId, userId)),
    db
      .select({
        id: inAppNotificationsTable.id,
        kind: inAppNotificationsTable.kind,
        title: inAppNotificationsTable.title,
        createdAt: inAppNotificationsTable.createdAt,
        readAt: inAppNotificationsTable.readAt,
      })
      .from(inAppNotificationsTable)
      .where(eq(inAppNotificationsTable.userId, userId))
      .orderBy(desc(inAppNotificationsTable.createdAt))
      .limit(30),
  ]);

  return { user, sessions, pushTokens, notifications };
}

/** SHA-256 of the typed device id, plus the text itself when it is a pasted hash. */
function deviceIdHashesFor(term: string): string[] {
  const hashes = [hashDeviceId(term)];
  if (isDeviceIdHash(term)) hashes.push(term.trim().toLowerCase());
  return hashes;
}

/**
 * Exact device-id match on `users.deviceIdHash` (every row has it; the legacy
 * plaintext `users.deviceId` is being cleared by the API and is never read here).
 */
export function deviceIdMatch(term: string): SQL {
  return inArray(usersTable.deviceIdHash, deviceIdHashesFor(term));
}

/**
 * Exact device-id match on `push_tokens.deviceId`, which stores the same
 * SHA-256 hex (API migration `PushJobReliability1720000017000`).
 */
export function pushTokenDeviceIdMatch(term: string): SQL {
  return inArray(pushTokensTable.deviceId, deviceIdHashesFor(term));
}

/**
 * OR-ed text predicates for the Users search box. Substring matches run on
 * email and display name (LIKE metacharacters escaped); device ids match exactly
 * by hash via `deviceUserIds` (from `findUserIdsByDeviceId`); the uuid `id` column is only
 * compared when the query is itself a UUID, so an email or name never reaches
 * Postgres as a uuid bind parameter.
 */
export function userTextSearchCondition(
  query: string,
  deviceUserIds: readonly string[] = [],
): SQL | undefined {
  const term = normalizeSearchTerm(query);
  if (!term) return undefined;
  const pattern = containsPattern(term);
  const conditions: SQL[] = [
    ilike(usersTable.email, pattern),
    ilike(usersTable.displayName, pattern),
  ];
  if (isUuid(term)) conditions.push(eq(usersTable.id, term.toLowerCase()));
  const ids = deviceUserIds.filter(isUuid);
  if (ids.length > 0) conditions.push(inArray(usersTable.id, ids));
  return or(...conditions);
}

export async function searchUsersExtended(
  query: string,
  limit = 50,
  offset = 0,
  filters: UserSearchFilters = {},
) {
  const db = getDb();
  const trimmed = normalizeSearchTerm(query) ?? "";
  const trimmedProvider = filters.provider?.trim();

  const baseWhere = whereAll([
    dateRangeOn(usersTable.createdAt, filters.from, filters.to),
    filters.accountType ? eq(usersTable.accountType, filters.accountType) : undefined,
    trimmedProvider ? eq(usersTable.provider, trimmedProvider) : undefined,
  ]);

  if (!trimmed) {
    return db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        displayName: usersTable.displayName,
        accountType: usersTable.accountType,
        provider: usersTable.provider,
        deviceIdHash: usersTable.deviceIdHash,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable)
      .where(baseWhere)
      .orderBy(desc(usersTable.createdAt))
      .limit(limit)
      .offset(offset);
  }

  const deviceUserIds = trimmed.includes("@") ? [] : await findUserIdsByDeviceId(trimmed);
  const textCondition = userTextSearchCondition(trimmed, deviceUserIds);

  return db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      displayName: usersTable.displayName,
      accountType: usersTable.accountType,
      provider: usersTable.provider,
      deviceIdHash: usersTable.deviceIdHash,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(whereAll([baseWhere, textCondition]))
    .orderBy(desc(usersTable.createdAt))
    .limit(limit)
    .offset(offset);
}
