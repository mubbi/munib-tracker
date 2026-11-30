"use server";

import {
  ADMIN_BROADCAST_CATEGORIES,
  type AdminBroadcastFilters,
  adminBroadcastsTable,
} from "@munib-tracker/db/schema";
import {
  ADMIN_BROADCAST_BODY_MAX,
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  ADMIN_BROADCAST_LINK_TYPES,
  ADMIN_BROADCAST_PLATFORMS,
  ADMIN_BROADCAST_SCHEDULE_MODES,
  ADMIN_BROADCAST_SUBTITLE_MAX,
  ADMIN_BROADCAST_TITLE_MAX,
} from "@munib-tracker/shared/admin-broadcasts";
import { APP_LOCALE_CODES } from "@munib-tracker/shared/i18n";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  type ActionResult,
  AdminActionValidationError,
  toActionFailure,
} from "@/lib/action-errors";
import { auditEntry, writeAuditLog } from "@/lib/audit";
import { assertBroadcastActions } from "@/lib/auth/action-guards";
import { getActionContext } from "@/lib/auth/guards";
import { getDb } from "@/lib/db";
import { getAdminEnv } from "@/lib/env";
import {
  countAudienceUsers,
  normalizeBroadcastFilters,
} from "@/lib/notifications/broadcastAudience";
import {
  broadcastDedupePrefix,
  type CreatedBroadcast,
  createBroadcastOnce,
  drizzleBroadcastCreateTransaction,
} from "@/lib/notifications/broadcastCreate";
import {
  buildBroadcastRouteData,
  parseScheduledWallClock,
  validateBroadcastLink,
} from "@/lib/notifications/broadcastRouteData";
import { checkTypedConfirmation } from "@/lib/notifications/broadcastSafeguards";

const filtersSchema = z.object({
  locales: z
    .array(z.string().trim().min(2).max(10))
    .optional()
    .refine(
      (values) =>
        !values || values.every((v) => (APP_LOCALE_CODES as readonly string[]).includes(v)),
      "Invalid locale code",
    ),
  activeWithinDays: z.number().int().min(1).max(365).optional(),
  inactiveForDays: z.number().int().min(1).max(365).optional(),
  platforms: z.array(z.enum(ADMIN_BROADCAST_PLATFORMS)).optional(),
});

const createBroadcastSchema = z.object({
  /** Client-generated per wizard session; makes a repeated submit idempotent. */
  requestId: z.uuid("Missing send request id — reload the page"),
  title: z.string().trim().min(1, "Title is required").max(ADMIN_BROADCAST_TITLE_MAX),
  body: z.string().trim().min(1, "Body is required").max(ADMIN_BROADCAST_BODY_MAX),
  subtitle: z.string().trim().max(ADMIN_BROADCAST_SUBTITLE_MAX).optional(),
  category: z.enum(ADMIN_BROADCAST_CATEGORIES),
  sendInApp: z.boolean(),
  sendPush: z.boolean(),
  scheduleMode: z.enum(ADMIN_BROADCAST_SCHEDULE_MODES),
  scheduleDate: z.string().optional(),
  scheduleTime: z.string().optional(),
  linkType: z.enum(ADMIN_BROADCAST_LINK_TYPES),
  internalScreen: z.enum(ADMIN_BROADCAST_INTERNAL_SCREENS).optional(),
  externalUrl: z.string().trim().optional(),
  filters: filtersSchema.optional(),
  /** Audience size the sender typed (required above the large-broadcast threshold). */
  confirmedAudience: z.number().int().nonnegative().optional(),
});

export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;

/** Shared validators throw plain `Error`s with admin-facing text — surface them as validation. */
function asValidation<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    throw new AdminActionValidationError(err instanceof Error ? err.message : "Invalid input");
  }
}

export async function createAdminBroadcast(
  raw: CreateBroadcastInput,
): Promise<ActionResult<CreatedBroadcast>> {
  try {
    const ctx = await getActionContext();
    assertBroadcastActions(ctx);

    const parsed = createBroadcastSchema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message ?? "Invalid broadcast input";
      throw new AdminActionValidationError(first);
    }

    const input = parsed.data;
    if (!input.sendInApp && !input.sendPush) {
      throw new AdminActionValidationError("Enable at least one of in-app or push delivery");
    }

    asValidation(() =>
      validateBroadcastLink(input.linkType, input.internalScreen, input.externalUrl),
    );

    const audience = "all_linked" as const;
    const filters = normalizeBroadcastFilters(input.filters ?? {});

    let scheduledAt: Date | null = null;
    let scheduledWallClock = null;
    if (input.scheduleMode !== "immediate") {
      if (!input.scheduleDate?.trim() || !input.scheduleTime?.trim()) {
        throw new AdminActionValidationError("Schedule date and time are required");
      }
      const parsedSchedule = asValidation(() =>
        parseScheduledWallClock(
          input.scheduleMode,
          input.scheduleDate ?? "",
          input.scheduleTime ?? "",
        ),
      );
      scheduledAt = parsedSchedule.scheduledAt;
      scheduledWallClock = parsedSchedule.scheduledWallClock;
    }

    // Counted outside the transaction: the pool has one connection, and a query
    // through getDb() inside db.transaction() would wait on itself.
    const totalUsers = await countAudienceUsers({ audience, filters });
    if (totalUsers === 0) {
      throw new AdminActionValidationError("No users match the selected filters");
    }

    // Large-broadcast safeguard: the typed size must match the server's count now.
    const threshold = getAdminEnv().ADMIN_BROADCAST_CONFIRM_THRESHOLD;
    const confirmation = checkTypedConfirmation({
      serverCount: totalUsers,
      typed: input.confirmedAudience,
      threshold,
    });
    if (confirmation.required && !confirmation.ok) {
      throw new AdminActionValidationError(
        confirmation.typed == null
          ? `This broadcast reaches ${totalUsers} users — type the audience size to confirm.`
          : `The audience is now ${totalUsers} users (you confirmed ${confirmation.typed}). Check the review step and type the new number.`,
      );
    }

    const dedupeKeyPrefix = broadcastDedupePrefix(input.requestId);
    const scheduled = input.scheduleMode !== "immediate";
    const created = await createBroadcastOnce(drizzleBroadcastCreateTransaction(getDb()), {
      adminUserId: ctx.adminUserId,
      dedupeKeyPrefix,
      totalUsers,
      scheduled,
      values: (id) => ({
        id,
        status: scheduled ? "scheduled" : "pending",
        category: input.category,
        audience,
        title: input.title,
        body: input.body,
        subtitle: input.subtitle?.trim() ? input.subtitle.trim() : null,
        routeData: buildBroadcastRouteData({
          broadcastId: id,
          linkType: input.linkType,
          internalScreen: input.internalScreen,
          externalUrl: input.externalUrl,
        }),
        filters,
        scheduleMode: input.scheduleMode,
        scheduledAt,
        scheduledWallClock,
        linkType: input.linkType,
        externalUrl: input.linkType === "external" ? (input.externalUrl?.trim() ?? null) : null,
        sendInApp: input.sendInApp,
        sendPush: input.sendPush,
        dedupeKeyPrefix,
        cursorUserId: "",
        totalUsers,
        createdByAdminId: ctx.adminUserId,
        createdByEmail: ctx.email,
      }),
      audit: (id) =>
        auditEntry(ctx, "create_admin_broadcast", "admin_broadcast", String(id), {
          category: input.category,
          audience,
          filters,
          scheduleMode: input.scheduleMode,
          sendInApp: input.sendInApp,
          sendPush: input.sendPush,
          totalUsers,
          title: input.title,
          requestId: input.requestId,
          ...(confirmation.required
            ? {
                large_audience: true,
                confirmedAudience: confirmation.typed,
                confirmThreshold: threshold,
              }
            : {}),
        }),
    });

    revalidatePath("/notifications");
    revalidatePath("/notifications/broadcasts");
    return { ok: true, data: created };
  } catch (error) {
    return toActionFailure(error);
  }
}

export async function previewBroadcastAudience(input: {
  filters?: AdminBroadcastFilters;
}): Promise<ActionResult<{ totalUsers: number }>> {
  try {
    const ctx = await getActionContext();
    assertBroadcastActions(ctx);
    // Server actions are directly POSTable — validate like createAdminBroadcast does.
    const parsed = filtersSchema.safeParse(input?.filters ?? {});
    if (!parsed.success) {
      throw new AdminActionValidationError(parsed.error.issues[0]?.message ?? "Invalid filters");
    }
    const filters = normalizeBroadcastFilters(parsed.data);
    const totalUsers = await countAudienceUsers({ audience: "all_linked", filters });
    return { ok: true, data: { totalUsers } };
  } catch (error) {
    return toActionFailure(error);
  }
}

function assertBroadcastId(broadcastId: unknown): asserts broadcastId is number {
  if (typeof broadcastId !== "number" || !Number.isSafeInteger(broadcastId) || broadcastId <= 0) {
    throw new AdminActionValidationError("Invalid broadcast id");
  }
}

const RESUMABLE_STATUSES = ["failed", "processing", "pending"] as const;
const CANCELLABLE_STATUSES = ["pending", "scheduled", "processing"] as const;

export async function cancelAdminBroadcast(broadcastId: number): Promise<ActionResult<null>> {
  try {
    const ctx = await getActionContext();
    assertBroadcastActions(ctx);
    assertBroadcastId(broadcastId);

    await getDb().transaction(async (tx) => {
      // Row lock: an in-flight batch's completion / failure UPDATE waits for this
      // and then no longer matches (those only apply to active statuses), so a
      // Cancel is never overwritten with `completed`.
      const [row] = await tx
        .select({ status: adminBroadcastsTable.status })
        .from(adminBroadcastsTable)
        .where(eq(adminBroadcastsTable.id, broadcastId))
        .limit(1)
        .for("update");
      if (!row) throw new AdminActionValidationError("Broadcast not found");
      if (!(CANCELLABLE_STATUSES as readonly string[]).includes(row.status)) {
        throw new AdminActionValidationError(
          `Cannot cancel a broadcast with status "${row.status}"`,
        );
      }
      await tx
        .update(adminBroadcastsTable)
        .set({ status: "cancelled", completedAt: new Date(), errorMessage: null })
        .where(eq(adminBroadcastsTable.id, broadcastId));
      await writeAuditLog(
        auditEntry(ctx, "cancel_admin_broadcast", "admin_broadcast", String(broadcastId), {
          previousStatus: row.status,
        }),
        tx,
      );
    });

    revalidatePath("/notifications/broadcasts");
    return { ok: true, data: null };
  } catch (error) {
    return toActionFailure(error);
  }
}

export async function resumeAdminBroadcast(broadcastId: number): Promise<ActionResult<null>> {
  try {
    const ctx = await getActionContext();
    assertBroadcastActions(ctx);
    assertBroadcastId(broadcastId);

    await getDb().transaction(async (tx) => {
      const [row] = await tx
        .select({
          status: adminBroadcastsTable.status,
          scheduleMode: adminBroadcastsTable.scheduleMode,
        })
        .from(adminBroadcastsTable)
        .where(eq(adminBroadcastsTable.id, broadcastId))
        .limit(1)
        .for("update");

      if (!row) throw new AdminActionValidationError("Broadcast not found");
      if (row.status === "completed" || row.status === "cancelled") {
        throw new AdminActionValidationError(
          `Cannot resume a broadcast with status "${row.status}"`,
        );
      }
      if (!(RESUMABLE_STATUSES as readonly string[]).includes(row.status)) {
        throw new AdminActionValidationError(`Broadcast is already ${row.status}`);
      }

      const nextStatus = row.scheduleMode === "immediate" ? "pending" : "scheduled";
      await tx
        .update(adminBroadcastsTable)
        .set({ status: nextStatus, errorMessage: null, completedAt: null })
        .where(eq(adminBroadcastsTable.id, broadcastId));
      await writeAuditLog(
        auditEntry(ctx, "resume_admin_broadcast", "admin_broadcast", String(broadcastId), {
          previousStatus: row.status,
          nextStatus,
        }),
        tx,
      );
    });

    revalidatePath("/notifications/broadcasts");
    return { ok: true, data: null };
  } catch (error) {
    return toActionFailure(error);
  }
}
