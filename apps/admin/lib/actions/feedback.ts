// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext. Call them from inline actions after
// getActionContext().
import "server-only";

import { revalidatePath } from "next/cache";
import { auditEntry, writeAuditLog } from "../audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertSupportActions,
} from "../auth/action-guards";
import { getDb } from "../db";
import { FEEDBACK_BULK_MAX, isAppFeedbackStatus } from "../feedback-triage";
import { bulkMarkAppFeedbackReviewed, updateAppFeedbackTriage } from "../queries/feedback";
import { isUuid } from "../query-conditions";
import { normalizeAdminNotes } from "./notes";

/** Feedback triage (D83): support / super_admin. Analytics stays read-only. */
export async function triageAppFeedback(
  ctx: ActionContext,
  input: { id: string; status: string; adminNotes?: string },
) {
  assertSupportActions(ctx);
  if (!isUuid(input.id)) throw new AdminActionValidationError("Feedback not found", "not_found");
  const status = input.status.trim();
  if (!isAppFeedbackStatus(status)) {
    throw new AdminActionValidationError("Invalid feedback status", "invalid_status");
  }
  const adminNotes = normalizeAdminNotes(input.adminNotes);
  await getDb().transaction(async (tx) => {
    const previous = await updateAppFeedbackTriage(tx, input.id, {
      status,
      adminNotes,
      now: new Date(),
    });
    if (!previous) throw new AdminActionValidationError("Feedback not found", "not_found");
    await writeAuditLog(
      auditEntry(ctx, "triage_app_feedback", "app_feedback", input.id, {
        from: previous.status,
        to: status,
        notesChanged: previous.adminNotes !== adminNotes,
      }),
      tx,
    );
  });
  revalidatePath("/feedback");
}

/**
 * Mark the given `new` feedback rows `reviewed` (at most FEEDBACK_BULK_MAX).
 * Rows are locked first; already-triaged rows are skipped. One audit row per
 * changed row, so each row's history stays complete when searched by id.
 */
export async function bulkMarkFeedbackReviewed(
  ctx: ActionContext,
  rawIds: readonly unknown[],
): Promise<{ updated: number }> {
  assertSupportActions(ctx);
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string"))];
  if (ids.length === 0 || ids.length > FEEDBACK_BULK_MAX || !ids.every(isUuid)) {
    throw new AdminActionValidationError("Invalid selection", "invalid_input");
  }
  const updated = await getDb().transaction(async (tx) => {
    const rows = await bulkMarkAppFeedbackReviewed(tx, ids, new Date());
    for (const row of rows) {
      await writeAuditLog(
        auditEntry(ctx, "bulk_triage_app_feedback", "app_feedback", row.id, {
          from: "new",
          to: "reviewed",
          batchSize: rows.length,
        }),
        tx,
      );
    }
    return rows.length;
  });
  revalidatePath("/feedback");
  return { updated };
}
