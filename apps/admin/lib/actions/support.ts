// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import { randomUUID } from "node:crypto";
import {
  ADMIN_ROLES,
  type AdminRole,
  adminSessionsTable,
  adminUsersTable,
  appVersionsTable,
  authSessionsTable,
  inAppNotificationsTable,
  pushTokensTable,
  usersTable,
} from "@munib-tracker/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changeAdminAccess, drizzleAdminAccessTransaction } from "@/lib/admin-access";
import {
  APP_VERSION_PLATFORMS,
  isAppVersionOrderValid,
  isAppVersionPlatform,
  isTvAppVersionPlatform,
  isValidAppVersion,
} from "@/lib/app-versions";
import { type AuditInput, auditEntry, updateAuditLogMetadata, writeAuditLog } from "@/lib/audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertManageAdmins,
  assertOpsActions,
  assertSupportActions,
} from "@/lib/auth/action-guards";
import { type AdminTx, getDb } from "@/lib/db";
import { prunePushTokens, recordExpoTickets } from "@/lib/notifications/broadcastPushLoader";
import {
  type PushDeliveryStats,
  type PushTargetRow,
  sendBroadcastPush,
} from "@/lib/notifications/pushDelivery";
import { requireUserExists } from "@/lib/queries/users";
import { isUuid, selectField } from "@/lib/query-conditions";
import { invalidateApiAppVersionCache } from "@/lib/redis/redisCronLock";
import {
  claimTestPushSlot,
  drizzleTestPushThrottleDeps,
  TEST_PUSH_AUDIT_ACTION,
  type TestPushThrottleDeps,
} from "@/lib/test-push-throttle";
import {
  parseUserMessage,
  USER_MESSAGE_KIND,
  userMessageDedupeKey,
  userMessageRouteData,
} from "@/lib/user-messaging";
import { isTombstoneEmail, normalizeEmail } from "@/lib/utils";
import { pushInboxRowToUser } from "./push-inbox-row";

/** Run `change` and its audit row in one transaction. */
async function auditedChange<T>(
  audit: (result: T) => AuditInput,
  change: (tx: AdminTx) => Promise<T>,
): Promise<T> {
  return getDb().transaction(async (tx) => {
    const result = await change(tx);
    await writeAuditLog(audit(result), tx);
    return result;
  });
}

function assertValidAdminRole(role: string): asserts role is AdminRole {
  if (!(ADMIN_ROLES as readonly string[]).includes(role)) {
    throw new AdminActionValidationError("Invalid admin role", "invalid_role");
  }
}

function assertUserId(userId: string): void {
  if (!isUuid(userId)) {
    throw new AdminActionValidationError("User not found", "not_found");
  }
}

const adminEmailSchema = z.email().max(320);

/** Server-side validation + normalisation for an allowlisted admin email. */
export function parseAdminEmail(raw: string): string {
  const email = normalizeEmail(raw);
  if (!adminEmailSchema.safeParse(email).success) {
    throw new AdminActionValidationError("Enter a valid email address", "invalid_email");
  }
  return email;
}

/**
 * Account type and sessions left after a support change, for the audit row: on
 * a guest, removing sessions / push tokens can drop the evidence that a person
 * uses it (it turns "unverified" and becomes an API cleanup candidate).
 */
type AccountStateAfter = { accountType: string; remainingSessions: number };

async function accountStateAfter(tx: AdminTx, userId: string): Promise<AccountStateAfter> {
  const [row] = await tx
    .select({
      accountType: usersTable.accountType,
      remainingSessions: selectField<number>(
        sql`(select count(*)::int from ${authSessionsTable} where ${authSessionsTable.userId} = ${usersTable.id})`,
      ),
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!row) throw new AdminActionValidationError("User not found", "not_found");
  return { accountType: row.accountType, remainingSessions: Number(row.remainingSessions) };
}

export async function revokeUserSession(ctx: ActionContext, sessionId: string, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  if (!isUuid(sessionId)) {
    throw new AdminActionValidationError("Session not found", "not_found");
  }
  await auditedChange(
    (state: AccountStateAfter) =>
      auditEntry(ctx, "revoke_user_session", "user", userId, { sessionId, ...state }),
    async (tx) => {
      const deleted = await tx
        .delete(authSessionsTable)
        .where(and(eq(authSessionsTable.id, sessionId), eq(authSessionsTable.userId, userId)))
        .returning({ id: authSessionsTable.id });
      if (deleted.length === 0) {
        throw new AdminActionValidationError("Session not found", "not_found");
      }
      return accountStateAfter(tx, userId);
    },
  );
  revalidatePath(`/users/${userId}`);
}

/** Sign the user out everywhere: delete every auth session (their refresh tokens stop working). */
export async function revokeAllUserSessions(ctx: ActionContext, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  const result = await auditedChange(
    (state: { revokedSessions: number; accountType: string }) =>
      auditEntry(ctx, "revoke_all_user_sessions", "user", userId, state),
    async (tx) => {
      const deleted = await tx
        .delete(authSessionsTable)
        .where(eq(authSessionsTable.userId, userId))
        .returning({ id: authSessionsTable.id });
      const { accountType } = await accountStateAfter(tx, userId);
      return { revokedSessions: deleted.length, accountType };
    },
  );
  revalidatePath(`/users/${userId}`);
  return result;
}

export async function clearUserPushTokens(ctx: ActionContext, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  const result = await auditedChange(
    (state: { clearedTokens: number; accountType: string }) =>
      auditEntry(ctx, "clear_push_tokens", "user", userId, state),
    async (tx) => {
      const deleted = await tx
        .delete(pushTokensTable)
        .where(eq(pushTokensTable.userId, userId))
        .returning({ id: pushTokensTable.id });
      const { accountType } = await accountStateAfter(tx, userId);
      return { clearedTokens: deleted.length, accountType };
    },
  );
  revalidatePath(`/users/${userId}`);
  return result;
}

export async function revokeAdminSession(ctx: ActionContext, sessionId: number) {
  assertManageAdmins(ctx);
  if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
    throw new AdminActionValidationError("Session not found", "not_found");
  }
  await getDb().transaction(async (tx) => {
    // Record whose session it was: once the row is gone the id alone says nothing.
    const [revoked] = await tx
      .delete(adminSessionsTable)
      .where(eq(adminSessionsTable.id, sessionId))
      .returning({ adminUserId: adminSessionsTable.adminUserId });
    if (!revoked) {
      throw new AdminActionValidationError("Session not found", "not_found");
    }
    const [owner] = await tx
      .select({ email: adminUsersTable.email })
      .from(adminUsersTable)
      .where(eq(adminUsersTable.id, revoked.adminUserId))
      .limit(1);
    await writeAuditLog(
      auditEntry(ctx, "revoke_admin_session", "admin_session", String(sessionId), {
        adminUserId: revoked.adminUserId,
        adminEmail: owner?.email ?? null,
      }),
      tx,
    );
  });
  revalidatePath("/administration");
}

export async function createAdminUser(
  ctx: ActionContext,
  input: { email: string; role: AdminRole },
) {
  assertManageAdmins(ctx);
  assertValidAdminRole(input.role);
  const email = parseAdminEmail(input.email);
  await auditedChange(
    // targetId is the normalised email (the allowlist key), matching sign-in rows.
    (id: number) =>
      auditEntry(ctx, "create_admin_user", "admin_user", email, { role: input.role, id }),
    async (tx) => {
      const [row] = await tx
        .insert(adminUsersTable)
        .values({ email, role: input.role, createdByAdminId: ctx.adminUserId })
        .onConflictDoNothing({ target: adminUsersTable.email })
        .returning({ id: adminUsersTable.id });
      if (!row) {
        throw new AdminActionValidationError(
          "An admin with that email already exists",
          "admin_exists",
        );
      }
      return row.id;
    },
  );
  revalidatePath("/administration");
}

export async function toggleAdminUser(ctx: ActionContext, adminUserId: number, enabled: boolean) {
  assertManageAdmins(ctx);
  await changeAdminAccess(drizzleAdminAccessTransaction(getDb()), ctx, adminUserId, {
    kind: "enabled",
    enabled,
  });
  revalidatePath("/administration");
}

export async function updateAdminRole(ctx: ActionContext, adminUserId: number, role: AdminRole) {
  assertManageAdmins(ctx);
  assertValidAdminRole(role);
  await changeAdminAccess(drizzleAdminAccessTransaction(getDb()), ctx, adminUserId, {
    kind: "role",
    role,
  });
  revalidatePath("/administration");
}

export async function upsertAppVersion(
  ctx: ActionContext,
  input: {
    platform: string;
    latestVersion: string;
    minSoftVersion: string;
    minHardVersion: string;
    message?: string;
    storeUrl?: string;
  },
) {
  assertOpsActions(ctx);
  const platform = input.platform.trim().toLowerCase();
  if (!isAppVersionPlatform(platform)) {
    throw new AdminActionValidationError(
      `Platform must be one of: ${APP_VERSION_PLATFORMS.join(", ")}`,
      "invalid_platform",
    );
  }
  const latestVersion = input.latestVersion.trim();
  const minSoftVersion = input.minSoftVersion.trim();
  const minHardVersion = input.minHardVersion.trim();
  if (![latestVersion, minSoftVersion, minHardVersion].every(isValidAppVersion)) {
    throw new AdminActionValidationError(
      "Versions must be in x.y.z format (e.g. 1.2.0)",
      "invalid_version",
    );
  }
  if (!isAppVersionOrderValid(latestVersion, minSoftVersion, minHardVersion)) {
    throw new AdminActionValidationError(
      "Versions must satisfy minimum hard ≤ minimum soft ≤ latest",
      "invalid_version_order",
    );
  }
  const message = input.message?.trim().slice(0, 500) || null;
  const storeUrl = input.storeUrl?.trim() || null;
  if (storeUrl && !/^https:\/\//i.test(storeUrl)) {
    throw new AdminActionValidationError("Store URL must start with https://", "invalid_store_url");
  }
  if (storeUrl && isTvAppVersionPlatform(platform)) {
    // TVs have no browser: the app always opens the TV store app (Apple TV App Store,
    // Play Store app, Amazon Appstore) and ignores this field.
    throw new AdminActionValidationError(
      "TV platforms open the TV's store app — leave Store URL empty",
      "invalid_store_url",
    );
  }

  await auditedChange(
    () =>
      auditEntry(ctx, "upsert_app_version", "app_version", platform, {
        latestVersion,
        minSoftVersion,
        minHardVersion,
      }),
    (tx) =>
      tx
        .insert(appVersionsTable)
        .values({ platform, latestVersion, minSoftVersion, minHardVersion, message, storeUrl })
        .onConflictDoUpdate({
          target: appVersionsTable.platform,
          set: {
            latestVersion,
            minSoftVersion,
            minHardVersion,
            message,
            storeUrl,
            updatedAt: new Date(),
          },
        }),
  );
  await invalidateApiAppVersionCache(platform);
  revalidatePath("/versions");
}

export async function deleteAppVersion(ctx: ActionContext, platform: string) {
  assertOpsActions(ctx);
  const p = platform.trim().toLowerCase();
  if (!isAppVersionPlatform(p)) {
    throw new AdminActionValidationError("Unknown platform", "invalid_platform");
  }
  await auditedChange(
    () => auditEntry(ctx, "delete_app_version", "app_version", p),
    (tx) => tx.delete(appVersionsTable).where(eq(appVersionsTable.platform, p)),
  );
  await invalidateApiAppVersionCache(p);
  revalidatePath("/versions");
}

export async function markAllNotificationsRead(ctx: ActionContext, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  const marked = await auditedChange(
    (count) => auditEntry(ctx, "mark_all_notifications_read", "user", userId, { marked: count }),
    async (tx) => {
      const rows = await tx
        .update(inAppNotificationsTable)
        .set({ readAt: new Date() })
        .where(
          and(eq(inAppNotificationsTable.userId, userId), isNull(inAppNotificationsTable.readAt)),
        )
        .returning({ id: inAppNotificationsTable.id });
      return rows.length;
    },
  );
  revalidatePath(`/users/${userId}`);
  return marked;
}

export async function sendTestPushToUser(
  ctx: ActionContext,
  userId: string,
  throttleDeps?: TestPushThrottleDeps,
) {
  assertSupportActions(ctx);
  await requireUserExists(userId);
  const db = getDb();

  const tokens: PushTargetRow[] = await db
    .select({
      userId: pushTokensTable.userId,
      token: pushTokensTable.token,
      platform: pushTokensTable.platform,
    })
    .from(pushTokensTable)
    .where(eq(pushTokensTable.userId, userId));

  if (tokens.length === 0) {
    throw new AdminActionValidationError("User has no push tokens registered", "no_push_tokens");
  }

  // Claimed atomically BEFORE the send: two quick submits can't both push.
  const slot = await claimTestPushSlot(
    throttleDeps ?? drizzleTestPushThrottleDeps(db),
    userId,
    auditEntry(ctx, TEST_PUSH_AUDIT_ACTION, "user", userId, {
      tokens: tokens.length,
      status: "pending",
    }),
  );

  let outcome: Record<string, unknown>;
  let stats: Omit<PushDeliveryStats, "invalidTokens" | "expoTickets">;
  try {
    const { invalidTokens, expoTickets, ...rest } = await sendBroadcastPush(tokens, {
      title: "Test notification",
      body: "Delivery test from Munib Tracker support — no action needed.",
      collapseId: `admin_test_${userId}`,
    });
    stats = rest;
    // Dead tokens found by a support test are pruned like broadcast fan-out; raw
    // token strings never leave the server action.
    await prunePushTokens(invalidTokens);
    await recordExpoTickets(expoTickets);
    outcome = {
      tokens: tokens.length,
      expoSent: stats.expoSent,
      webSent: stats.webSent,
      failed: stats.failed,
      pruned: invalidTokens.length,
    };
  } catch (error) {
    // The slot stays claimed (the push may have left); record that the send errored.
    if (slot.auditId != null) {
      await updateAuditLogMetadata(slot.auditId, { tokens: tokens.length, status: "error" });
    }
    throw error;
  }

  // The push already left the server, so this audit can't share a transaction with it.
  if (slot.auditId != null) {
    await updateAuditLogMetadata(slot.auditId, outcome);
  } else {
    await writeAuditLog(auditEntry(ctx, TEST_PUSH_AUDIT_ACTION, "user", userId, outcome));
  }
  revalidatePath(`/users/${userId}`);
  return stats;
}

export type MessageUserResult = { pushed: boolean; sent: number; failed: number };

/**
 * "Message this user": one `system` row in the user's in-app inbox (title, body,
 * optional allowlisted link), optionally pushed to their registered devices.
 * The row and its audit entry commit together; the push goes out afterwards,
 * so its counters are merged into the audit metadata. The audit never stores
 * the message text — only its kind, lengths, link and push outcome.
 */
export async function messageUser(
  ctx: ActionContext,
  userId: string,
  raw: { title?: unknown; body?: unknown; href?: unknown; push?: unknown },
): Promise<MessageUserResult> {
  assertSupportActions(ctx);
  assertUserId(userId);
  const parsed = parseUserMessage(raw);
  if (!parsed.ok) {
    throw new AdminActionValidationError("Invalid message", "invalid_message");
  }
  const message = parsed.value;
  const baseMetadata: Record<string, unknown> = {
    kind: USER_MESSAGE_KIND,
    titleLength: message.title.length,
    bodyLength: message.body.length,
    link: message.href,
    push: message.push,
  };

  const { notificationId, auditId } = await getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    if (!user) throw new AdminActionValidationError("User not found", "not_found");
    if (isTombstoneEmail(user.email)) {
      throw new AdminActionValidationError("Account closed", "account_closed");
    }
    const [row] = await tx
      .insert(inAppNotificationsTable)
      .values({
        userId,
        kind: USER_MESSAGE_KIND,
        title: message.title,
        body: message.body,
        routeData: userMessageRouteData(message),
        dedupeKey: userMessageDedupeKey(randomUUID()),
      })
      .returning({ id: inAppNotificationsTable.id });
    if (!row) throw new Error("In-app notification insert returned no row");
    const id = await writeAuditLog(
      auditEntry(ctx, "message_user", "user", userId, { notificationId: row.id, ...baseMetadata }),
      tx,
    );
    return { notificationId: row.id, auditId: id };
  });

  const result: MessageUserResult = { pushed: message.push, sent: 0, failed: 0 };
  if (message.push) {
    const push = await pushInboxRowToUser({
      userId,
      notificationId,
      title: message.title,
      body: message.body,
      routeData: userMessageRouteData(message),
      collapseId: `admin_message_${notificationId}`,
    });
    result.sent = push.sent;
    result.failed = push.failed;
    await updateAuditLogMetadata(auditId, { notificationId, ...baseMetadata, ...push.outcome });
  }
  revalidatePath(`/users/${userId}`);
  return result;
}
