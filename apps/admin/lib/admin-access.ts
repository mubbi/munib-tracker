import "server-only";
import { type AdminRole, adminSessionsTable, adminUsersTable } from "@munib-tracker/db/schema";
import { and, asc, eq, or } from "drizzle-orm";
import { AdminActionForbiddenError, AdminActionValidationError } from "./action-errors";
import { type AuditInput, auditEntry, writeAuditLog } from "./audit";
import type { ActionContext } from "./auth/action-guards";
import type { AdminDb } from "./db";

/** A role change or an enable/disable of another admin account. */
export type AdminAccessChange =
  | { kind: "role"; role: AdminRole }
  | { kind: "enabled"; enabled: boolean };

type AdminAccessRow = { id: number; role: AdminRole; enabled: boolean };

/**
 * Data access for {@link changeAdminAccess}, always bound to ONE open transaction.
 * `lockForAccessChange` must take row locks (SELECT … FOR UPDATE) on the target
 * and on every enabled super_admin, so two concurrent demotions serialise: the
 * second waits for the first to commit and then sees the post-change state.
 */
export type AdminAccessStore = {
  lockForAccessChange(targetId: number): Promise<AdminAccessRow[]>;
  applyChange(targetId: number, change: AdminAccessChange): Promise<void>;
  revokeSessions(targetId: number): Promise<number>;
  writeAudit(entry: AuditInput): Promise<void>;
};

export type AdminAccessTransaction = <T>(
  work: (store: AdminAccessStore) => Promise<T>,
) => Promise<T>;

/** True when applying `change` to `target` would leave zero enabled super_admins. */
export function wouldRemoveLastSuperAdmin(
  lockedRows: readonly AdminAccessRow[],
  target: AdminAccessRow,
  change: AdminAccessChange,
): boolean {
  if (target.role !== "super_admin" || !target.enabled) return false;
  const losesSuperAdmin =
    change.kind === "role" ? change.role !== "super_admin" : change.enabled === false;
  if (!losesSuperAdmin) return false;
  const others = lockedRows.filter(
    (row) => row.id !== target.id && row.role === "super_admin" && row.enabled,
  );
  return others.length === 0;
}

function isNoop(target: AdminAccessRow, change: AdminAccessChange): boolean {
  return change.kind === "role" ? target.role === change.role : target.enabled === change.enabled;
}

/**
 * Change another admin's role or enabled flag atomically: lock → last-super_admin
 * guard → update → revoke that admin's sessions (on disable or any role change) →
 * audit, all in one transaction. A stolen cookie therefore dies with the
 * disable, and re-enabling the account later does not revive it.
 */
export async function changeAdminAccess(
  transaction: AdminAccessTransaction,
  ctx: ActionContext,
  targetId: number,
  change: AdminAccessChange,
): Promise<{ revokedSessions: number }> {
  if (!Number.isSafeInteger(targetId) || targetId <= 0) {
    throw new AdminActionValidationError("Admin not found", "not_found");
  }
  if (targetId === ctx.adminUserId) {
    throw new AdminActionForbiddenError(
      change.kind === "role"
        ? "You cannot change your own role"
        : "You cannot disable your own account",
      "self_change",
    );
  }

  return transaction(async (store) => {
    const locked = await store.lockForAccessChange(targetId);
    const target = locked.find((row) => row.id === targetId);
    if (!target) {
      throw new AdminActionValidationError("Admin not found", "not_found");
    }
    if (wouldRemoveLastSuperAdmin(locked, target, change)) {
      throw new AdminActionForbiddenError(
        "Cannot demote or disable the last active super_admin",
        "last_super_admin",
      );
    }
    const noop = isNoop(target, change);
    if (!noop) await store.applyChange(targetId, change);

    const revoke =
      !noop && (change.kind === "role" || (change.kind === "enabled" && !change.enabled));
    const revokedSessions = revoke ? await store.revokeSessions(targetId) : 0;

    const action =
      change.kind === "role"
        ? "update_admin_role"
        : change.enabled
          ? "enable_admin_user"
          : "disable_admin_user";
    await store.writeAudit(
      auditEntry(ctx, action, "admin_user", String(targetId), {
        ...(change.kind === "role" ? { role: change.role, previousRole: target.role } : {}),
        revokedSessions,
      }),
    );
    return { revokedSessions };
  });
}

/** Drizzle-backed {@link AdminAccessTransaction}: one `db.transaction` per change. */
export function drizzleAdminAccessTransaction(db: AdminDb): AdminAccessTransaction {
  return (work) =>
    db.transaction(async (tx) =>
      work({
        async lockForAccessChange(targetId) {
          // Lock in id order so concurrent changes can't deadlock each other.
          return tx
            .select({
              id: adminUsersTable.id,
              role: adminUsersTable.role,
              enabled: adminUsersTable.enabled,
            })
            .from(adminUsersTable)
            .where(
              or(
                eq(adminUsersTable.id, targetId),
                and(eq(adminUsersTable.role, "super_admin"), eq(adminUsersTable.enabled, true)),
              ),
            )
            .orderBy(asc(adminUsersTable.id))
            .for("update");
        },
        async applyChange(targetId, change) {
          await tx
            .update(adminUsersTable)
            .set(
              change.kind === "role"
                ? { role: change.role, updatedAt: new Date() }
                : { enabled: change.enabled, updatedAt: new Date() },
            )
            .where(eq(adminUsersTable.id, targetId));
        },
        async revokeSessions(targetId) {
          const deleted = await tx
            .delete(adminSessionsTable)
            .where(eq(adminSessionsTable.adminUserId, targetId))
            .returning({ id: adminSessionsTable.id });
          return deleted.length;
        },
        async writeAudit(entry) {
          await writeAuditLog(entry, tx);
        },
      }),
    );
}
