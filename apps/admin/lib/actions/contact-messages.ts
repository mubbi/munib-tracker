// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import { CONTACT_MESSAGE_STATUSES, type ContactMessageStatus } from "@munib-tracker/db/schema";
import { revalidatePath } from "next/cache";
import { auditEntry, writeAuditLog } from "../audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertSupportActions,
} from "../auth/action-guards";
import { getDb } from "../db";
import { updateContactMessageTriage } from "../queries/contact-messages";
import { normalizeAdminNotes } from "./notes";

export async function triageContactMessage(
  ctx: ActionContext,
  input: { id: string; status: string; adminNotes?: string },
) {
  assertSupportActions(ctx);
  const status = input.status.trim() as ContactMessageStatus;
  if (!(CONTACT_MESSAGE_STATUSES as readonly string[]).includes(status)) {
    throw new AdminActionValidationError("Invalid contact message status", "invalid_status");
  }
  const adminNotes = normalizeAdminNotes(input.adminNotes);
  await getDb().transaction(async (tx) => {
    const updated = await updateContactMessageTriage(input.id, { status, adminNotes }, tx);
    if (!updated) {
      throw new AdminActionValidationError("Contact message not found", "not_found");
    }
    // `status` kept for existing audit consumers; `from` makes the transition traceable.
    await writeAuditLog(
      auditEntry(ctx, "triage_contact_message", "contact_message", input.id, {
        status,
        from: updated.previousStatus,
        to: status,
        notesChanged: updated.previousNotes !== adminNotes,
      }),
      tx,
    );
  });
  revalidatePath("/contact-messages");
  revalidatePath(`/contact-messages/${input.id}`);
}
