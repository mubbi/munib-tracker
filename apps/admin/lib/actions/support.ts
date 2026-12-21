// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import {
  ADMIN_ROLES,
  type AdminRole,
  adminSessionsTable,
  adminUsersTable,
  appVersionsTable,
  authSessionsTable,
  inAppNotificationsTable,
  pushTokensTable,
} from "@munib-tracker/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changeAdminAccess, drizzleAdminAccessTransaction } from "@/lib/admin-access";
import {
  isAppVersionOrderValid,
  isAppVersionPlatform,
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
import { isUuid } from "@/lib/query-conditions";
import { invalidateApiAppVersionCache } from "@/lib/redis/redisCronLock";
import {
  claimTestPushSlot,
  drizzleTestPushThrottleDeps,
  TEST_PUSH_AUDIT_ACTION,
  type TestPushThrottleDeps,
} from "@/lib/test-push-throttle";
import { normalizeEmail } from "@/lib/utils";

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

export async function revokeUserSession(ctx: ActionContext, sessionId: string, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  if (!isUuid(sessionId)) {
    throw new AdminActionValidationError("Session not found", "not_found");
  }
  await auditedChange(
    () => auditEntry(ctx, "revoke_user_session", "user", userId, { sessionId }),
    (tx) =>
      tx
        .delete(authSessionsTable)
        .where(and(eq(authSessionsTable.id, sessionId), eq(authSessionsTable.userId, userId))),
  );
  revalidatePath(`/users/${userId}`);
}

export async function clearUserPushTokens(ctx: ActionContext, userId: string) {
  assertSupportActions(ctx);
  assertUserId(userId);
  await auditedChange(
    () => auditEntry(ctx, "clear_push_tokens", "user", userId),
    (tx) => tx.delete(pushTokensTable).where(eq(pushTokensTable.userId, userId)),
  );
  revalidatePath(`/users/${userId}`);
}

export async function revokeAdminSession(ctx: ActionContext, sessionId: number) {
  assertManageAdmins(ctx);
  await auditedChange(
    () => auditEntry(ctx, "revoke_admin_session", "admin_session", String(sessionId)),
    (tx) => tx.delete(adminSessionsTable).where(eq(adminSessionsTable.id, sessionId)),
  );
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
      "Platform must be ios, android, or web",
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
  await auditedChange(
    () => auditEntry(ctx, "mark_all_notifications_read", "user", userId),
    (tx) =>
      tx
        .update(inAppNotificationsTable)
        .set({ readAt: new Date() })
        .where(
          and(eq(inAppNotificationsTable.userId, userId), isNull(inAppNotificationsTable.readAt)),
        ),
  );
  revalidatePath(`/users/${userId}`);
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
