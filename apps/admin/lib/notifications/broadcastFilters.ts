import "server-only";
import {
  type AdminBroadcastAudience,
  type AdminBroadcastFilters,
  authSessionsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { canonicalBroadcastFilters } from "@munib-tracker/shared/admin-broadcasts";
import { type AnyColumn, and, eq, exists, notExists, type SQL, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { LINKED_USER_SQL } from "@/lib/guest-quality";
import { AUTH_SESSION_LAST_ACTIVE_SQL, escapeLike } from "@/lib/query-conditions";
import { pushTokenFilterValues } from "./broadcastFilterUtils";

// Broadcasts go to live linked accounts only (never guests or closed accounts).

/**
 * `push_tokens` predicate for the broadcast's platform / language filters, or
 * undefined when neither is set. Used for the audience EXISTS and for the
 * devices a batch pushes to.
 */
export function pushTokenMatchSql(filters: AdminBroadcastFilters): SQL | undefined {
  const { platforms, locales } = pushTokenFilterValues(filters);
  const inList = (column: AnyColumn, values: string[]) =>
    sql`${column} in (${sql.join(
      values.map((value) => sql`${value}`),
      sql`, `,
    )})`;
  return and(
    platforms.length > 0 ? inList(pushTokensTable.clientPlatform, platforms) : undefined,
    locales.length > 0 ? inList(pushTokensTable.locale, locales) : undefined,
  );
}

/** The user has a push token matching the device filters (any token when there are none). */
export function matchingPushTokenExistsSql(filters: AdminBroadcastFilters): SQL {
  return exists(
    getDb()
      .select({ id: pushTokensTable.id })
      .from(pushTokensTable)
      .where(and(eq(pushTokensTable.userId, usersTable.id), pushTokenMatchSql(filters))),
  );
}

function buildFilterConditions(filters: AdminBroadcastFilters): SQL[] {
  const db = getDb();
  const conditions: SQL[] = [];

  if (pushTokenMatchSql(filters)) {
    // One token must match every device filter — the same token set the push
    // goes to (`loadPushTargetsForUsers`), so reach and delivery agree.
    conditions.push(matchingPushTokenExistsSql(filters));
  }

  if (filters.activeWithinDays != null && filters.activeWithinDays > 0) {
    const days = Math.floor(filters.activeWithinDays);
    conditions.push(
      exists(
        db
          .select({ id: authSessionsTable.id })
          .from(authSessionsTable)
          .where(
            and(
              eq(authSessionsTable.userId, usersTable.id),
              sql`${AUTH_SESSION_LAST_ACTIVE_SQL} >= now() - (${days}::int * interval '1 day')`,
            ),
          ),
      ),
    );
  }

  if (filters.inactiveForDays != null && filters.inactiveForDays > 0) {
    const days = Math.floor(filters.inactiveForDays);
    conditions.push(
      notExists(
        db
          .select({ id: authSessionsTable.id })
          .from(authSessionsTable)
          .where(
            and(
              eq(authSessionsTable.userId, usersTable.id),
              sql`${AUTH_SESSION_LAST_ACTIVE_SQL} >= now() - (${days}::int * interval '1 day')`,
            ),
          ),
      ),
    );
  }

  return conditions;
}

/** Audience filter SQL — Munib only supports `all_linked`. */
export function audienceWhereClause(
  _audience: AdminBroadcastAudience,
  filters: AdminBroadcastFilters,
): SQL | undefined {
  return and(LINKED_USER_SQL, ...buildFilterConditions(filters));
}

/** Users without an inbox row for this broadcast yet (dedupe key `<prefix>-<userId>`). */
export function notYetDeliveredSql(dedupeKeyPrefix: string): SQL {
  return sql`not exists (
    select 1 from in_app_notifications ian
    where ian."userId" = ${usersTable.id}
      and ian."dedupeKey" like ${`${escapeLike(dedupeKeyPrefix)}-%`}
  )`;
}

export function buildAudienceUserSelect(
  audience: AdminBroadcastAudience,
  filters: AdminBroadcastFilters,
  dedupeKeyPrefix?: string,
) {
  const conditions = [
    audienceWhereClause(audience, filters),
    dedupeKeyPrefix ? notYetDeliveredSql(dedupeKeyPrefix) : undefined,
  ].filter((c): c is SQL => c !== undefined);

  return {
    where: conditions.length > 0 ? and(...conditions) : undefined,
  };
}

export function normalizeBroadcastFilters(raw: AdminBroadcastFilters): AdminBroadcastFilters {
  return canonicalBroadcastFilters(raw);
}
