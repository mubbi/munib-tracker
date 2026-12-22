import { NextResponse } from "next/server";
import { auditEntry, writeAuditLog } from "@/lib/audit";
import { rejectCrossOrigin } from "@/lib/auth/csrf";
import { getRequestMeta } from "@/lib/auth/guards";
import { getSession } from "@/lib/auth/session";
import { createRunBudget, PROCESS_ROUTE_MAX_DURATION_S } from "@/lib/notifications/broadcastBudget";
import {
  BroadcastBatchError,
  describeBroadcastError,
  runBroadcastWithinBudget,
} from "@/lib/notifications/broadcastProcessor";
import { canSendBroadcasts } from "@/lib/permissions";

/**
 * Must equal PROCESS_ROUTE_MAX_DURATION_S (Next needs a literal here). The run
 * budget only starts a batch while a worst-case batch still fits, so a request
 * never hits this limit mid-batch.
 */
export const maxDuration = 60;

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const forbidden = rejectCrossOrigin(request);
  if (forbidden) return forbidden;

  // JSON 401/403, never `redirect()`: a redirect becomes a 307 the wizard's fetch
  // would follow to an HTML page and mistake for a successful batch.
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Every broadcast-sending role also has the Notifications module.
  if (!canSendBroadcasts(session.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: raw } = await context.params;
  const broadcastId = Number(raw);
  if (!Number.isSafeInteger(broadcastId) || broadcastId <= 0) {
    return NextResponse.json({ error: "Invalid broadcast id" }, { status: 400 });
  }

  const { ipAddress } = await getRequestMeta();
  const ctx = { ...session, ipAddress };
  const budget = createRunBudget(PROCESS_ROUTE_MAX_DURATION_S);

  try {
    const result = await runBroadcastWithinBudget(broadcastId, budget);
    // Every manual trigger is audited (one row per request, not per batch).
    await writeAuditLog(
      auditEntry(ctx, "process_admin_broadcast", "admin_broadcast", String(broadcastId), {
        batches: result.batches,
        done: result.done,
        waiting: result.waiting === true,
        status: result.broadcast.status,
        usersProcessed: result.broadcast.usersProcessed,
        durationMs: budget.elapsedMs(),
      }),
    ).catch((err: unknown) => {
      console.error("[admin broadcasts] audit write failed:", describeBroadcastError(err));
    });

    return NextResponse.json({
      done: result.done,
      waiting: result.waiting === true,
      batchesProcessed: result.batches,
      broadcast: {
        id: result.broadcast.id,
        status: result.broadcast.status,
        usersProcessed: result.broadcast.usersProcessed,
        totalUsers: result.broadcast.totalUsers,
        inAppSent: result.broadcast.inAppSent,
        pushExpoSent: result.broadcast.pushExpoSent,
        pushWebSent: result.broadcast.pushWebSent,
        pushFailed: result.broadcast.pushFailed,
        openedCount: result.broadcast.openedCount,
        clickedCount: result.broadcast.clickedCount,
        errorMessage: result.broadcast.errorMessage,
      },
    });
  } catch (err) {
    // Error class + message only — never the raw object (driver detail, tokens, endpoints).
    console.error(
      "[admin broadcasts] manual process failed:",
      broadcastId,
      describeBroadcastError(err),
    );
    await writeAuditLog(
      auditEntry(ctx, "process_admin_broadcast", "admin_broadcast", String(broadcastId), {
        failed: true,
        durationMs: budget.elapsedMs(),
      }),
    ).catch(() => undefined);
    // A batch failure carries the reason already stored on the row (the same
    // `describeBroadcastError` text the history shows); anything else stays generic.
    const error =
      err instanceof BroadcastBatchError
        ? `Broadcast processing failed — ${err.message}`
        : "Broadcast processing failed";
    return NextResponse.json({ error }, { status: 500 });
  }
}
