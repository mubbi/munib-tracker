// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import { randomUUID } from "node:crypto";
import {
  contentReportsTable,
  inAppNotificationsTable,
  userMediaTable,
  usersTable,
} from "@munib-tracker/db/schema";
import {
  CONTENT_REPORT_STATUSES,
  type ContentReportStatus,
} from "@munib-tracker/shared/types/content-report";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auditEntry, updateAuditLogMetadata, writeAuditLog } from "../audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertModerateReports,
  assertSupportActions,
} from "../auth/action-guards";
import { getDb } from "../db";
import {
  bulkSetReportStatus,
  lockOpenReportsForContent,
  updateContentReportStatus,
} from "../queries/reports";
import { isUuid } from "../query-conditions";
import { formatContentKey, parseContentKey } from "../report-insights";
import {
  parseReportReply,
  REPORT_REPLY_KIND,
  reportReplyDedupeKey,
  reportReplyRouteData,
} from "../report-reply";
import { isTombstoneEmail } from "../utils";
import { ADMIN_NOTES_MAX, normalizeAdminNotes } from "./notes";
import { pushInboxRowToUser } from "./push-inbox-row";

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
    // `status` kept for existing audit consumers; `from` makes the transition traceable.
    await writeAuditLog(
      auditEntry(ctx, "triage_content_report", "content_report", input.id, {
        status,
        from: updated.previousStatus,
        to: status,
        notesChanged: updated.previousNotes !== adminNotes,
      }),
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
  // Only the DB row goes: the stored file (Cloudinary / disk) must be removed by
  // hand, so its storage path is kept in the audit row and returned.
  const deleted = await getDb().transaction(async (tx) => {
    const [row] = await tx.delete(userMediaTable).where(eq(userMediaTable.id, mediaId)).returning({
      id: userMediaTable.id,
      userId: userMediaTable.userId,
      storagePath: userMediaTable.storagePath,
      sizeBytes: userMediaTable.sizeBytes,
    });
    if (!row) {
      throw new AdminActionValidationError("Media not found", "not_found");
    }
    await writeAuditLog(
      auditEntry(ctx, "delete_user_media", "user_media", mediaId, {
        userId: row.userId,
        storagePath: row.storagePath,
        sizeBytes: row.sizeBytes,
      }),
      tx,
    );
    return row;
  });
  revalidatePath("/media");
  revalidatePath(`/users/${deleted.userId}`);
  return { userId: deleted.userId, storagePath: deleted.storagePath };
}

/**
 * Set every open report about one piece of content (`<kind>:<contentId>`) to
 * `status` in one transaction, optionally appending a shared admin note.
 *
 * The reports are locked FOR UPDATE first (oldest first, at most
 * `BULK_TRIAGE_MAX`), so the count, the update and the audit agree even if a
 * new report arrives meanwhile. One audit row per report (`bulk_triage_content_report`,
 * same `{ status, from, to }` shape as single triage plus the batch size): each
 * report's own audit history stays complete when searched by its id.
 */
export async function bulkTriageContentReports(
  ctx: ActionContext,
  input: { contentKey: string; status: string; note?: string },
): Promise<{ updated: number }> {
  assertModerateReports(ctx);
  const key = parseContentKey(input.contentKey);
  if (!key) throw new AdminActionValidationError("Invalid content", "invalid_input");
  const status = input.status.trim() as ContentReportStatus;
  if (!(CONTENT_REPORT_STATUSES as readonly string[]).includes(status)) {
    throw new AdminActionValidationError("Invalid report status", "invalid_status");
  }
  const note = normalizeAdminNotes(input.note);
  const contentKey = formatContentKey(key.kind, key.contentId);
  const changed = await getDb().transaction(async (tx) => {
    const locked = await lockOpenReportsForContent(tx, key);
    if (locked.length === 0) {
      throw new AdminActionValidationError("No open reports for that content", "not_found");
    }
    const updated = await bulkSetReportStatus(
      tx,
      locked.map((r) => r.id),
      { status, note, notesMax: ADMIN_NOTES_MAX },
    );
    for (const report of locked) {
      await writeAuditLog(
        auditEntry(ctx, "bulk_triage_content_report", "content_report", report.id, {
          status,
          from: report.status,
          to: status,
          notesChanged: note != null,
          contentKey,
          batchSize: locked.length,
        }),
        tx,
      );
    }
    return updated.map((r) => r.id);
  });
  revalidatePath("/reports");
  for (const id of changed) revalidatePath(`/reports/${id}`);
  return { updated: changed.length };
}

export type ReportReplyResult = { pushed: boolean; sent: number; failed: number };

/**
 * Reply to a report's author (D84): in one transaction store the reply on the
 * report (`adminReply`, `repliedAt` — shown on My reports by new app builds) and
 * add an inbox row that opens My reports; then optionally push it. Sending
 * again replaces the stored reply and adds a new inbox row. Closed accounts are
 * refused. The audit row holds lengths and the outcome, never the text.
 */
export async function replyToContentReport(
  ctx: ActionContext,
  reportId: string,
  raw: { title?: unknown; reply?: unknown; push?: unknown },
): Promise<ReportReplyResult> {
  assertModerateReports(ctx);
  if (!isUuid(reportId)) throw new AdminActionValidationError("Report not found", "not_found");
  const parsed = parseReportReply(raw);
  if (!parsed.ok) throw new AdminActionValidationError("Invalid reply", "invalid_reply");
  const { title, reply, push } = parsed.value;
  const routeData = reportReplyRouteData(reportId);
  const baseMetadata: Record<string, unknown> = {
    titleLength: title.length,
    replyLength: reply.length,
    push,
  };

  const { userId, notificationId, auditId, replaced } = await getDb().transaction(async (tx) => {
    const [report] = await tx
      .select({
        userId: contentReportsTable.userId,
        previousReply: contentReportsTable.adminReply,
      })
      .from(contentReportsTable)
      .where(eq(contentReportsTable.id, reportId))
      .for("update");
    if (!report) throw new AdminActionValidationError("Report not found", "not_found");
    const [user] = await tx
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, report.userId))
      .limit(1);
    if (!user || isTombstoneEmail(user.email)) {
      throw new AdminActionValidationError("Account closed", "account_closed");
    }
    const now = new Date();
    await tx
      .update(contentReportsTable)
      .set({ adminReply: reply, repliedAt: now, updatedAt: now })
      .where(eq(contentReportsTable.id, reportId));
    const [row] = await tx
      .insert(inAppNotificationsTable)
      .values({
        userId: report.userId,
        kind: REPORT_REPLY_KIND,
        title,
        body: reply,
        routeData,
        dedupeKey: reportReplyDedupeKey(reportId, randomUUID()),
      })
      .returning({ id: inAppNotificationsTable.id });
    if (!row) throw new Error("In-app notification insert returned no row");
    const id = await writeAuditLog(
      auditEntry(ctx, "reply_content_report", "content_report", reportId, {
        notificationId: row.id,
        replaced: report.previousReply != null,
        ...baseMetadata,
      }),
      tx,
    );
    return {
      userId: report.userId,
      notificationId: row.id,
      auditId: id,
      replaced: report.previousReply != null,
    };
  });

  const result: ReportReplyResult = { pushed: push, sent: 0, failed: 0 };
  if (push) {
    const outcome = await pushInboxRowToUser({
      userId,
      notificationId,
      title,
      body: reply,
      routeData,
      collapseId: `report_reply_${notificationId}`,
    });
    result.sent = outcome.sent;
    result.failed = outcome.failed;
    await updateAuditLogMetadata(auditId, {
      notificationId,
      replaced,
      ...baseMetadata,
      ...outcome.outcome,
    });
  }
  revalidatePath("/reports");
  revalidatePath(`/reports/${reportId}`);
  return result;
}
