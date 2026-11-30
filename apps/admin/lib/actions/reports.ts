// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import { userMediaTable } from "@munib-tracker/db/schema";
import {
  CONTENT_REPORT_STATUSES,
  type ContentReportStatus,
} from "@munib-tracker/shared/types/content-report";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auditEntry, writeAuditLog } from "../audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertModerateReports,
  assertSupportActions,
} from "../auth/action-guards";
import { getDb } from "../db";
import { updateContentReportStatus } from "../queries/reports";
import { isUuid } from "../query-conditions";
import { normalizeAdminNotes } from "./notes";

export async function triageContentReport(
  ctx: ActionContext,
  input: { id: string; status: string; adminNotes?: string },
) {
  assertModerateReports(ctx);
  const status = input.status.trim() as ContentReportStatus;
  if (!(CONTENT_REPORT_STATUSES as readonly string[]).includes(status)) {
    throw new AdminActionValidationError("Invalid report status", "invalid_status");
  }
  const adminNotes = normalizeAdminNotes(input.adminNotes);
  await getDb().transaction(async (tx) => {
    const updated = await updateContentReportStatus(input.id, { status, adminNotes }, tx);
    if (!updated) {
      throw new AdminActionValidationError("Report not found", "not_found");
    }
    await writeAuditLog(
      auditEntry(ctx, "triage_content_report", "content_report", input.id, { status }),
      tx,
    );
  });
  revalidatePath("/reports");
  revalidatePath(`/reports/${input.id}`);
}

export async function deleteUserMedia(ctx: ActionContext, mediaId: string) {
  assertSupportActions(ctx);
  if (!isUuid(mediaId)) {
    throw new AdminActionValidationError("Media not found", "not_found");
  }
  const userId = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .delete(userMediaTable)
      .where(eq(userMediaTable.id, mediaId))
      .returning({ id: userMediaTable.id, userId: userMediaTable.userId });
    if (!row) {
      throw new AdminActionValidationError("Media not found", "not_found");
    }
    await writeAuditLog(
      auditEntry(ctx, "delete_user_media", "user_media", mediaId, { userId: row.userId }),
      tx,
    );
    return row.userId;
  });
  revalidatePath("/media");
  revalidatePath(`/users/${userId}`);
}
