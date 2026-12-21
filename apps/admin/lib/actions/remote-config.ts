// Plain server-only helpers, NOT a "use server" module: every export trusts the
// caller-supplied ActionContext. Call them from inline actions after
// getActionContext().
import "server-only";

import { randomUUID } from "node:crypto";
import { appRemoteConfigTable } from "@munib-tracker/db/schema";
import {
  parseRemoteConfigBanner,
  REMOTE_CONFIG_BANNER_KEY,
  remoteConfigSwitchKey,
} from "@munib-tracker/shared/remote-config";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auditEntry, writeAuditLog } from "../audit";
import {
  type ActionContext,
  AdminActionValidationError,
  assertOpsActions,
} from "../auth/action-guards";
import { type AdminTx, getDb } from "../db";
import { isRemoteConfigSwitch, parseBannerForm } from "../remote-config-admin";

/**
 * Remote config writes (D85): super_admin / ops only. Each change locks its row,
 * upserts it with the admin's email and writes a before/after audit row in the
 * same transaction. The API serves the result within its 60 s cache.
 */

async function lockRow(tx: AdminTx, key: string) {
  const [row] = await tx
    .select({ value: appRemoteConfigTable.value })
    .from(appRemoteConfigTable)
    .where(eq(appRemoteConfigTable.key, key))
    .for("update");
  return row ?? null;
}

async function upsertRow(tx: AdminTx, ctx: ActionContext, key: string, value: unknown) {
  const now = new Date();
  await tx
    .insert(appRemoteConfigTable)
    .values({ key, value, updatedAt: now, updatedByEmail: ctx.email })
    .onConflictDoUpdate({
      target: appRemoteConfigTable.key,
      set: { value, updatedAt: now, updatedByEmail: ctx.email },
    });
}

function revalidate() {
  revalidatePath("/remote-config");
  revalidatePath("/dashboard");
}

export async function setRemoteConfigSwitch(ctx: ActionContext, name: string, enabled: boolean) {
  assertOpsActions(ctx);
  if (!isRemoteConfigSwitch(name)) {
    throw new AdminActionValidationError("Unknown switch", "invalid_switch");
  }
  const key = remoteConfigSwitchKey(name);
  await getDb().transaction(async (tx) => {
    const previous = await lockRow(tx, key);
    const before = (previous?.value as { enabled?: unknown } | undefined)?.enabled;
    await upsertRow(tx, ctx, key, { enabled });
    await writeAuditLog(
      auditEntry(ctx, "set_remote_config_switch", "remote_config", key, {
        // A missing row is the default (on).
        from: typeof before === "boolean" ? before : true,
        to: enabled,
      }),
      tx,
    );
  });
  revalidate();
}

/** Publish (or replace) the banner. A new id makes it reappear for users who dismissed the last one. */
export async function saveRemoteConfigBanner(
  ctx: ActionContext,
  raw: { message?: unknown; severity?: unknown; platforms?: unknown[] },
) {
  assertOpsActions(ctx);
  const parsed = parseBannerForm(raw, randomUUID());
  if (!parsed.ok) throw new AdminActionValidationError("Invalid banner", "invalid_banner");
  await getDb().transaction(async (tx) => {
    const previous = await lockRow(tx, REMOTE_CONFIG_BANNER_KEY);
    await upsertRow(tx, ctx, REMOTE_CONFIG_BANNER_KEY, parsed.banner);
    await writeAuditLog(
      auditEntry(ctx, "save_remote_config_banner", "remote_config", REMOTE_CONFIG_BANNER_KEY, {
        from: parseRemoteConfigBanner(previous?.value),
        to: parsed.banner,
      }),
      tx,
    );
  });
  revalidate();
}

export async function clearRemoteConfigBanner(ctx: ActionContext) {
  assertOpsActions(ctx);
  await getDb().transaction(async (tx) => {
    const previous = await lockRow(tx, REMOTE_CONFIG_BANNER_KEY);
    if (!previous) return;
    await tx
      .delete(appRemoteConfigTable)
      .where(eq(appRemoteConfigTable.key, REMOTE_CONFIG_BANNER_KEY));
    await writeAuditLog(
      auditEntry(ctx, "clear_remote_config_banner", "remote_config", REMOTE_CONFIG_BANNER_KEY, {
        from: parseRemoteConfigBanner(previous.value),
        to: null,
      }),
      tx,
    );
  });
  revalidate();
}
