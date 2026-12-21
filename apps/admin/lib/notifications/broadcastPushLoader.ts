import "server-only";
import type { AdminBroadcastFilters } from "@munib-tracker/db/schema";
import { pushTokensTable } from "@munib-tracker/db/schema";
import { and, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { pushTokenMatchSql } from "./broadcastFilters";
import type { PushTargetRow } from "./pushDelivery";

/**
 * Load push tokens for a user batch; drops duplicate token strings. Only the
 * devices matching the broadcast's platform / language filters are returned —
 * the users were picked for having such a token, not for all their devices.
 */
export async function loadPushTargetsForUsers(
  userIds: readonly string[],
  filters: AdminBroadcastFilters = {},
): Promise<PushTargetRow[]> {
  if (userIds.length === 0) return [];
  const db = getDb();
  const rows = await db
    .select({
      userId: pushTokensTable.userId,
      token: pushTokensTable.token,
      platform: pushTokensTable.platform,
    })
    .from(pushTokensTable)
    .where(and(inArray(pushTokensTable.userId, [...userIds]), pushTokenMatchSql(filters)));

  const seen = new Set<string>();
  const unique: PushTargetRow[] = [];
  for (const row of rows) {
    if (seen.has(row.token)) continue;
    seen.add(row.token);
    unique.push(row);
  }
  return unique;
}

/**
 * Delete tokens a push provider reported as permanently gone (Expo
 * `DeviceNotRegistered`, Web Push 404/410). Best-effort — a failed prune must
 * never fail the broadcast batch that already delivered.
 */
export async function prunePushTokens(tokens: readonly string[]): Promise<void> {
  if (tokens.length === 0) return;
  try {
    await getDb()
      .delete(pushTokensTable)
      .where(inArray(pushTokensTable.token, [...new Set(tokens)]));
  } catch {
    // Retried naturally on the next broadcast that hits the same token.
  }
}

/**
 * Store each token's latest Expo ticket (`push_tokens.expoTicketId/At`) so the
 * API's receipt check prunes tokens Expo later reports DeviceNotRegistered
 * (that error usually arrives in the receipt, not the ticket). Best-effort and
 * after delivery — it never affects a batch's claim or counters.
 */
export async function recordExpoTickets(
  tickets: readonly { token: string; ticketId: string }[],
): Promise<void> {
  if (tickets.length === 0) return;
  try {
    const values = sql.join(
      tickets.map((t) => sql`(${t.token}, ${t.ticketId})`),
      sql`, `,
    );
    // A JS Date (sent as UTC, `lib/db.ts`), not `now()`: the column is a UTC
    // `timestamp without time zone`, and `now()` would follow the DB TimeZone.
    await getDb().execute(sql`
      update ${pushTokensTable}
      set "expoTicketId" = v.ticket_id, "expoTicketAt" = ${new Date()}::timestamp
      from (values ${values}) as v(token, ticket_id)
      where ${pushTokensTable.token} = v.token
    `);
  } catch {
    // Receipts are a hygiene signal; the next broadcast records fresh tickets.
  }
}
