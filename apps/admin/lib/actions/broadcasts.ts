"use server";

import { type AdminBroadcastFilters, adminBroadcastsTable } from "@munib-tracker/db/schema";
import {
  adminBroadcastFiltersSchema,
  type CreateAdminBroadcastInput,
  createAdminBroadcastSchema,
} from "@munib-tracker/shared/admin-broadcast-schema";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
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
  countPushReachableUsers,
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
import { isScheduleInPast } from "@/lib/notifications/localTime";

// Input schemas are shared contracts (`@munib-tracker/shared/admin-broadcast-schema`).
const filtersSchema = adminBroadcastFiltersSchema;
const createBroadcastSchema = createAdminBroadcastSchema;

export type CreateBroadcastInput = CreateAdminBroadcastInput;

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
      if (
        isScheduleInPast(
          { scheduleMode: input.scheduleMode, scheduledAt, scheduledWallClock },
          new Date(),
        )
      ) {
        throw new AdminActionValidationError(
          input.scheduleMode === "fixed_utc"
            ? "The scheduled time is in the past — pick a future UTC date and time."
            : "That local time has already passed in every time zone — pick a later date.",
        );
      }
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
}): Promise<ActionResult<{ totalUsers: number; pushReachableUsers: number }>> {
  try {
    const ctx = await getActionContext();
    assertBroadcastActions(ctx);
    // Server actions are directly POSTable — validate like createAdminBroadcast does.
    const parsed = filtersSchema.safeParse(input?.filters ?? {});
    if (!parsed.success) {
      throw new AdminActionValidationError(parsed.error.issues[0]?.message ?? "Invalid filters");
    }
    const filters = normalizeBroadcastFilters(parsed.data);
    const [totalUsers, pushReachableUsers] = await Promise.all([
      countAudienceUsers({ audience: "all_linked", filters }),
      countPushReachableUsers({ audience: "all_linked", filters }),
    ]);
    return { ok: true, data: { totalUsers, pushReachableUsers } };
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
