import "server-only";
import { adminAuditLogTable } from "@munib-tracker/db/schema";
import { and, eq, gte, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { after } from "next/server";
import { type AuditInput, writeAuditLog } from "./audit";
import { clientIpFromHeaders } from "./client-ip";
import { getDb } from "./db";
import { getAdminEnv } from "./env";
import {
  isPrefetchRequest,
  type PiiAuditActor,
  type PiiAuditEvent,
  type PiiAuditOutcome,
  recordPersonalDataAccess,
} from "./pii-audit-core";

export { PII_AUDIT_ACTIONS } from "./pii-audit-core";

async function hasRecentAuditRow(entry: AuditInput, since: Date): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: adminAuditLogTable.id })
    .from(adminAuditLogTable)
    .where(
      and(
        entry.adminUserId != null
          ? eq(adminAuditLogTable.adminUserId, entry.adminUserId)
          : isNull(adminAuditLogTable.adminUserId),
        eq(adminAuditLogTable.action, entry.action),
        entry.targetType != null ? eq(adminAuditLogTable.targetType, entry.targetType) : undefined,
        entry.targetId != null ? eq(adminAuditLogTable.targetId, entry.targetId) : undefined,
        gte(adminAuditLogTable.createdAt, since),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Audit a personal-data view or identity search from a page. Call it only
 * where identifiers are actually rendered for the viewer's role. Router
 * prefetches are skipped (detail pages also sit behind a loading boundary, so a
 * prefetch never renders them); the write runs after the response via
 * `after()`, is de-duplicated per admin + target for a minute, and never fails
 * the page.
 */
export async function auditPersonalDataAccess(
  session: { adminUserId: number; email: string; role: PiiAuditActor["role"] },
  event: PiiAuditEvent | null,
): Promise<PiiAuditOutcome | "not_applicable"> {
  if (!event) return "not_applicable";
  try {
    const h = await headers();
    return recordPersonalDataAccess({ ...session, ipAddress: clientIpFromHeaders(h) }, event, {
      isPrefetch: isPrefetchRequest(h),
      secret: getAdminEnv().ADMIN_SESSION_SECRET,
      hasRecent: hasRecentAuditRow,
      write: async (entry) => {
        await writeAuditLog(entry);
      },
      schedule: (task) => after(task),
    });
  } catch (err) {
    console.error(
      "[admin audit] personal-data view not recorded:",
      err instanceof Error ? err.name : "unknown error",
    );
    return "error";
  }
}
