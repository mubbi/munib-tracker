import "server-only";
import type { AdminAuditRole } from "@munib-tracker/db/schema";
import { adminAuditLogTable } from "@munib-tracker/db/schema";
import { eq } from "drizzle-orm";
import { type AdminExecutor, getDb } from "./db";

export type AuditInput = {
  adminUserId?: number | null;
  adminEmail: string;
  adminRole: AdminAuditRole;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
};

/**
 * Insert one `admin_audit_log` row. Pass the open transaction (`tx`) so the audit
 * row commits — or rolls back — together with the change it records.
 */
export async function writeAuditLog(
  input: AuditInput,
  db: AdminExecutor = getDb(),
): Promise<number> {
  const [row] = await db
    .insert(adminAuditLogTable)
    .values({
      adminUserId: input.adminUserId != null && input.adminUserId > 0 ? input.adminUserId : null,
      adminEmail: input.adminEmail,
      adminRole: input.adminRole,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? null,
      ipAddress: input.ipAddress ?? null,
    })
    .returning({ id: adminAuditLogTable.id });
  if (!row) throw new Error("audit log: INSERT … RETURNING returned no row");
  return row.id;
}

/** Audit row for an action performed by the admin in `ctx`. */
export function auditEntry(
  ctx: { adminUserId: number; email: string; role: AdminAuditRole; ipAddress?: string },
  action: string,
  targetType?: string,
  targetId?: string,
  metadata?: Record<string, unknown>,
): AuditInput {
  return {
    adminUserId: ctx.adminUserId,
    adminEmail: ctx.email,
    adminRole: ctx.role,
    action,
    targetType,
    targetId,
    metadata,
    ipAddress: ctx.ipAddress,
  };
}

/** Replace the metadata of an audit row written earlier in the same operation (e.g. a pending marker). */
export async function updateAuditLogMetadata(
  id: number,
  metadata: Record<string, unknown>,
  db: AdminExecutor = getDb(),
): Promise<void> {
  await db.update(adminAuditLogTable).set({ metadata }).where(eq(adminAuditLogTable.id, id));
}
