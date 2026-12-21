import "server-only";
import {
  authSessionsTable,
  inAppNotificationsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { GUEST_FOOTPRINT_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { count, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { AdminActionValidationError } from "../auth/action-guards";
import { getDb } from "../db";
import { hashDeviceId, isDeviceIdHash } from "../device-id";
import {
  CLOSED_ACCOUNT_SQL,
  type FootprintTable,
  type GuestQualityFilter,
  guestQualityCondition,
  HUMAN_SIGNAL_SQL,
  LINKED_USER_SQL,
} from "../guest-quality";
import {
  containsPattern,
  dateRangeOn,
  isUuid,
  MAX_SEARCH_LENGTH,
  normalizeSearchTerm,
  selectField,
  whereAll,
} from "../query-conditions";
import type { SyncEntityRow } from "../user-diagnostics";
import type { AccountTypeFilter, UserSort } from "../user-support";

export type UserSearchFilters = {
  from?: Date;
  to?: Date;
  provider?: string;
  /** `user` = live linked accounts, `closed` = deleted (tombstoned) accounts. */
  accountType?: AccountTypeFilter;
  /** Verified / unverified guests only (implies guests). */
  guestQuality?: GuestQualityFilter;
  /** List order (default newest sign-up first). */
  sort?: UserSort;
};

/** Columns for the Users list, incl. last session activity and whether a person is evident. */
const USER_LIST_COLUMNS = {
  id: usersTable.id,
  email: usersTable.email,
  displayName: usersTable.displayName,
  accountType: usersTable.accountType,
  provider: usersTable.provider,
  deviceIdHash: usersTable.deviceIdHash,
  createdAt: usersTable.createdAt,
  lastActiveAt: selectField<Date | string | null>(
    // `at time zone 'UTC'`: the column is UTC without a zone; as timestamptz the
    // driver parses the right instant whatever the server's local zone is.
    sql`(select max(coalesce(${authSessionsTable.rotatedAt}, ${authSessionsTable.createdAt})) at time zone 'UTC' from ${authSessionsTable} where ${authSessionsTable.userId} = ${usersTable.id})`,
  ),
  humanSignal: selectField<boolean>(HUMAN_SIGNAL_SQL),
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

  const [sessions, pushTokens, notifications, footprint] = await Promise.all([
    db
      .select({
        id: authSessionsTable.id,
        createdAt: authSessionsTable.createdAt,
        rotatedAt: authSessionsTable.rotatedAt,
        refreshExpiresAt: authSessionsTable.refreshExpiresAt,
        appVersion: authSessionsTable.appVersion,
        appPlatform: authSessionsTable.appPlatform,
        lastSeenAt: authSessionsTable.lastSeenAt,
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
    // One round trip: a row count per guest-footprint table (circles included).
    db.execute(
      sql`select ${sql.join(
        GUEST_FOOTPRINT_COLUMNS.map(({ table, column }) => {
          const t = sql.identifier(table);
          return sql`(select count(*)::int from ${t} where ${t}.${sql.identifier(column)} = ${userId}) as ${sql.identifier(table)}`;
        }),
        sql`, `,
      )}`,
    ),
  ]);

  return {
    user,
    sessions,
    pushTokens,
    notifications,
    footprints: Object.fromEntries(
      GUEST_FOOTPRINT_COLUMNS.map(({ table }) => [table, Number(footprint.rows[0]?.[table] ?? 0)]),
    ) as Record<FootprintTable, number>,
  };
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

function accountTypeCondition(filter: AccountTypeFilter | undefined): SQL | undefined {
  if (filter === "user") return LINKED_USER_SQL;
  if (filter === "closed") return CLOSED_ACCOUNT_SQL;
  if (filter === "guest") return eq(usersTable.accountType, "guest");
  return undefined;
}

/** WHERE for the Users list and its total (filters + search box). */
async function userSearchWhere(
  query: string,
  filters: UserSearchFilters,
): Promise<SQL | undefined> {
  const trimmed = normalizeSearchTerm(query) ?? "";
  const trimmedProvider = filters.provider?.trim();
  const baseWhere = whereAll([
    dateRangeOn(usersTable.createdAt, filters.from, filters.to),
    accountTypeCondition(filters.accountType),
    trimmedProvider ? eq(usersTable.provider, trimmedProvider) : undefined,
    guestQualityCondition(filters.guestQuality),
  ]);
  if (!trimmed) return baseWhere;
  const deviceUserIds = trimmed.includes("@") ? [] : await findUserIdsByDeviceId(trimmed);
  return whereAll([baseWhere, userTextSearchCondition(trimmed, deviceUserIds)]);
}

export async function searchUsersExtended(
  query: string,
  limit = 50,
  offset = 0,
  filters: UserSearchFilters = {},
) {
  const db = getDb();
  const where = await userSearchWhere(query, filters);
  // Last active: newest session activity first; accounts that never signed in go last.
  const order =
    filters.sort === "lastActive"
      ? [sql`${USER_LIST_COLUMNS.lastActiveAt} desc nulls last`, desc(usersTable.createdAt)]
      : [desc(usersTable.createdAt)];
  return db
    .select(USER_LIST_COLUMNS)
    .from(usersTable)
    .where(where)
    .orderBy(...order)
    .limit(limit)
    .offset(offset);
}

/** Total rows matching the same filters + search as {@link searchUsersExtended}. */
export async function countUsersExtended(
  query: string,
  filters: UserSearchFilters = {},
): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ count: count() })
    .from(usersTable)
    .where(await userSearchWhere(query, filters));
  return Number(row?.count ?? 0);
}

export type UserSurfaceRegistration = {
  kind: "live_activity" | "surface";
  /** APNs environment (Live Activity) or channel (surface push). */
  label: string;
  status: string;
  createdAt: Date | null;
  expiresAt: Date | null;
  lastPushAt: Date | null;
};

export type UserDeliveryFailure = {
  pipeline: "live_activity" | "surface";
  phase: string;
  lastError: string | null;
  attempts: number;
  at: Date | null;
};

export type UserDiagnostics = {
  sync: SyncEntityRow[];
  /** Server time of the user's last "reset app data" (the `data_reset` marker's `updatedAt`). */
  resetAt: Date | null;
  registrations: UserSurfaceRegistration[];
  failures: UserDeliveryFailure[];
};

type DiagRows = Record<string, unknown>[];

const toDate = (value: unknown): Date | null =>
  value == null ? null : value instanceof Date ? value : new Date(String(value));

/**
 * Support diagnostics for one user. Counts and timestamps only: sync `data` is
 * never read (the reset time is the marker row's own `updatedAt`), and push
 * tokens / Web Push targets never leave the database. UTC `timestamp without
 * time zone` columns are returned `at time zone 'UTC'`.
 */
export async function getUserDiagnostics(userId: string): Promise<UserDiagnostics> {
  if (!isUuid(userId)) return { sync: [], resetAt: null, registrations: [], failures: [] };
  const db = getDb();
  const run = async (query: SQL) => (await db.execute(query)).rows as DiagRows;
  const [sync, reset, liveActivity, surface, liveFailure, surfaceFailure] = await Promise.all([
    run(sql`
      select "entity",
             count(*) filter (where "deletedAt" is null)::int as live,
             count(*) filter (where "deletedAt" is not null)::int as deleted,
             max("serverUpdatedAt") as "lastServerUpdateAt"
      from "sync_records" where "userId" = ${userId}
      group by "entity"`),
    run(sql`
      select "updatedAt" at time zone 'UTC' as "resetAt"
      from "sync_records"
      where "userId" = ${userId} and "entity" = 'data_reset' and "deletedAt" is null
      limit 1`),
    run(sql`
      select "apnsEnvironment" as label, "status",
             "createdAt" at time zone 'UTC' as "createdAt",
             "expiresAt" at time zone 'UTC' as "expiresAt",
             "lastPushAt" at time zone 'UTC' as "lastPushAt"
      from "live_activity_push_tokens" where "userId" = ${userId}
      order by "createdAt" desc limit 20`),
    run(sql`
      select "channel" as label, "status",
             "createdAt" at time zone 'UTC' as "createdAt",
             "expiresAt" at time zone 'UTC' as "expiresAt",
             "lastPushAt" at time zone 'UTC' as "lastPushAt"
      from "surface_push_registrations" where "userId" = ${userId}
      order by "createdAt" desc limit 20`),
    run(sql`
      select j."phase", j."lastError", j."attempts", j."updatedAt" at time zone 'UTC' as at
      from "live_activity_push_jobs" j
      join "live_activity_push_tokens" t on t."id" = j."activityTokenId"
      where t."userId" = ${userId} and j."status" = 'failed'
      order by j."updatedAt" desc limit 1`),
    run(sql`
      select j."phase", j."lastError", j."attempts", j."updatedAt" at time zone 'UTC' as at
      from "surface_push_jobs" j
      join "surface_push_registrations" r on r."id" = j."registrationId"
      where r."userId" = ${userId} and j."status" = 'failed'
      order by j."updatedAt" desc limit 1`),
  ]);
  const registration =
    (kind: UserSurfaceRegistration["kind"]) =>
    (r: Record<string, unknown>): UserSurfaceRegistration => ({
      kind,
      label: String(r.label ?? ""),
      status: String(r.status ?? ""),
      createdAt: toDate(r.createdAt),
      expiresAt: toDate(r.expiresAt),
      lastPushAt: toDate(r.lastPushAt),
    });
  const failure =
    (pipeline: UserDeliveryFailure["pipeline"]) =>
    (r: Record<string, unknown>): UserDeliveryFailure => ({
      pipeline,
      phase: String(r.phase ?? ""),
      lastError: r.lastError == null ? null : String(r.lastError),
      attempts: Number(r.attempts ?? 0),
      at: toDate(r.at),
    });
  return {
    sync: sync.map((r) => ({
      entity: String(r.entity),
      live: Number(r.live ?? 0),
      deleted: Number(r.deleted ?? 0),
      lastServerUpdateAt: toDate(r.lastServerUpdateAt),
    })),
    resetAt: toDate(reset[0]?.resetAt),
    registrations: [
      ...liveActivity.map(registration("live_activity")),
      ...surface.map(registration("surface")),
    ],
    failures: [
      ...liveFailure.map(failure("live_activity")),
      ...surfaceFailure.map(failure("surface")),
    ],
  };
}
