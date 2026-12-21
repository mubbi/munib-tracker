// Server-only helper (not "use server"): no auth of its own — call it only after
// the calling action has checked the admin's role and saved the inbox row.
import "server-only";

import { inAppNotificationsTable, pushTokensTable } from "@munib-tracker/db/schema";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { prunePushTokens, recordExpoTickets } from "../notifications/broadcastPushLoader";
import { type PushTargetRow, sendBroadcastPush } from "../notifications/pushDelivery";

export type InboxRowPushResult = {
  sent: number;
  failed: number;
  /** Audit metadata: token count, sent / failed / pruned, `status: "error"` on a thrown send. */
  outcome: Record<string, unknown>;
};

/**
 * Push one saved inbox row to every device of its user ("Message this user",
 * report replies). Dead tokens are pruned, Expo tickets recorded for the
 * receipt check, and the row is stamped `pushedAt` when any device got it. A
 * failed send is reported, never thrown: the inbox row is already saved.
 */
export async function pushInboxRowToUser(input: {
  userId: string;
  notificationId: number;
  title: string;
  body: string;
  routeData: Record<string, unknown>;
  collapseId: string;
}): Promise<InboxRowPushResult> {
  const tokens: PushTargetRow[] = await getDb()
    .select({
      userId: pushTokensTable.userId,
      token: pushTokensTable.token,
      platform: pushTokensTable.platform,
    })
    .from(pushTokensTable)
    .where(eq(pushTokensTable.userId, input.userId));
  const result: InboxRowPushResult = { sent: 0, failed: 0, outcome: { tokens: tokens.length } };
  if (tokens.length === 0) return result;
  try {
    const { invalidTokens, expoTickets, ...stats } = await sendBroadcastPush(tokens, {
      title: input.title,
      body: input.body,
      routeData: input.routeData,
      collapseId: input.collapseId,
      inAppIdsByUserId: new Map([[input.userId, input.notificationId]]),
    });
    await prunePushTokens(invalidTokens);
    await recordExpoTickets(expoTickets);
    result.sent = stats.expoSent + stats.webSent;
    result.failed = stats.failed; // already includes timeouts
    result.outcome = {
      ...result.outcome,
      sent: result.sent,
      failed: result.failed,
      pruned: invalidTokens.length,
    };
    if (result.sent > 0) {
      await getDb()
        .update(inAppNotificationsTable)
        .set({ pushedAt: new Date() })
        .where(eq(inAppNotificationsTable.id, input.notificationId));
    }
  } catch {
    result.failed = tokens.length;
    result.outcome = { ...result.outcome, sent: 0, failed: tokens.length, status: "error" };
  }
  return result;
}
