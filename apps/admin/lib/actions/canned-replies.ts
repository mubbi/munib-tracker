// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext, so exposing them as server actions would let a
// client POST forge its own role. Call them from inline actions after
// getActionContext().
import "server-only";

import { cannedRepliesTable } from "@munib-tracker/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auditEntry, writeAuditLog } from "@/lib/audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertSupportActions,
} from "@/lib/auth/action-guards";
import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db-errors";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type CannedReplyInput = { slug: string; title: string; body: string; tags?: string };

type NormalizedCannedReply = { slug: string; title: string; body: string; tags: string[] };

/** Validate + normalize a canned-reply form payload (slug is the unique key). */
function normalizeCannedReply(input: CannedReplyInput): NormalizedCannedReply {
  const slug = input.slug.trim().toLowerCase().slice(0, 80);
  const title = input.title.trim().slice(0, 200);
  const body = input.body.trim().slice(0, 8000);
  if (!slug || !title || !body) {
    throw new AdminActionValidationError("Slug, title, and body are required", "missing_fields");
  }
  if (!SLUG_RE.test(slug)) {
    throw new AdminActionValidationError(
      "Slug must be lowercase letters, numbers, and dashes (e.g. sync-help)",
      "invalid_slug",
    );
  }
  const tags = [
    ...new Set(
      (input.tags ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);
  return { slug, title, body, tags };
}

function revalidate() {
  revalidatePath("/playbooks");
}

/**
 * Run a slug-writing transaction, mapping a unique-index violation (two admins
 * racing past the pre-check) to the same fixed `slug_exists` code.
 */
async function withSlugGuard(slug: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AdminActionValidationError(`Slug "${slug}" already exists`, "slug_exists");
    }
    throw error;
  }
}

export async function createCannedReply(ctx: ActionContext, input: CannedReplyInput) {
  assertSupportActions(ctx);
  const { slug, title, body, tags } = normalizeCannedReply(input);
  await withSlugGuard(slug, () =>
    getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: cannedRepliesTable.id })
        .from(cannedRepliesTable)
        .where(eq(cannedRepliesTable.slug, slug))
        .limit(1);
      if (existing) {
        throw new AdminActionValidationError(`Slug "${slug}" already exists`, "slug_exists");
      }
      const [row] = await tx
        .insert(cannedRepliesTable)
        .values({ slug, title, body, tags })
        .returning({ id: cannedRepliesTable.id });
      if (!row) throw new Error("canned reply: INSERT … RETURNING returned no row");
      await writeAuditLog(
        auditEntry(ctx, "create_canned_reply", "canned_reply", String(row.id), { slug, tags }),
        tx,
      );
    }),
  );
  revalidate();
}

export async function updateCannedReply(ctx: ActionContext, id: number, input: CannedReplyInput) {
  assertSupportActions(ctx);
  const { slug, title, body, tags } = normalizeCannedReply(input);
  await withSlugGuard(slug, () =>
    getDb().transaction(async (tx) => {
      const [clash] = await tx
        .select({ id: cannedRepliesTable.id })
        .from(cannedRepliesTable)
        .where(and(eq(cannedRepliesTable.slug, slug), ne(cannedRepliesTable.id, id)))
        .limit(1);
      if (clash) {
        throw new AdminActionValidationError(
          `Slug "${slug}" is already used by another reply`,
          "slug_exists",
        );
      }
      const updated = await tx
        .update(cannedRepliesTable)
        .set({ slug, title, body, tags, updatedAt: new Date() })
        .where(eq(cannedRepliesTable.id, id))
        .returning({ id: cannedRepliesTable.id });
      if (updated.length === 0) {
        throw new AdminActionValidationError("Canned reply not found", "not_found");
      }
      await writeAuditLog(
        auditEntry(ctx, "update_canned_reply", "canned_reply", String(id), { slug }),
        tx,
      );
    }),
  );
  revalidate();
}

export async function deleteCannedReply(ctx: ActionContext, id: number) {
  assertSupportActions(ctx);
  await getDb().transaction(async (tx) => {
    const deleted = await tx
      .delete(cannedRepliesTable)
      .where(eq(cannedRepliesTable.id, id))
      .returning({ id: cannedRepliesTable.id });
    // Only audit a real deletion — a stale/duplicate submit just refreshes the list.
    if (deleted.length > 0) {
      await writeAuditLog(auditEntry(ctx, "delete_canned_reply", "canned_reply", String(id)), tx);
    }
  });
  revalidate();
}
