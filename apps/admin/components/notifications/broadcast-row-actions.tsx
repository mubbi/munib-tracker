"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { buttonClasses } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action-errors";
import { cancelAdminBroadcast, resumeAdminBroadcast } from "@/lib/actions/broadcasts";
import type { BroadcastRowActionState } from "@/lib/notifications/broadcastHistory";
import {
  type BroadcastProgress,
  driveBroadcastBatches,
  postBroadcastProcess,
  progressLabel,
} from "@/lib/notifications/broadcastSendLoop";
import { formatNumber } from "@/lib/utils";
import { useLeaveWarning } from "./use-leave-warning";

type BroadcastRowActionsProps = {
  broadcastId: number;
  totalUsers: number | null;
  actions: BroadcastRowActionState;
};

const GENERIC_ERROR = "Something went wrong. Please try again.";

/**
 * Cancel (with an inline confirm), Resume a failed send, and Process now —
 * drives the batch route from this browser with inline progress, for an
 * immediate send that stalled (tab closed mid-send, cron off) or a due fixed-UTC
 * send. Only rendered for roles that can send broadcasts.
 */
export function BroadcastRowActions({
  broadcastId,
  totalUsers,
  actions,
}: BroadcastRowActionsProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [progress, setProgress] = useState<BroadcastProgress | null>(null);
  const [processing, setProcessing] = useState(false);
  useLeaveWarning(processing);

  if (!actions.canCancel && !actions.canResume && !actions.canProcessNow) return null;
  const busy = pending || processing;

  const run = (action: () => Promise<ActionResult<null>>) => {
    setError(null);
    setConfirmingCancel(false);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setError(result.error);
      } catch {
        // Unexpected server error — production hides its message anyway.
        setError(GENERIC_ERROR);
      }
      router.refresh();
    });
  };

  const processNow = async () => {
    setError(null);
    setProcessing(true);
    try {
      await driveBroadcastBatches(broadcastId, totalUsers ?? 0, postBroadcastProcess, setProgress);
    } catch (err) {
      setError(err instanceof Error ? err.message : GENERIC_ERROR);
    } finally {
      setProcessing(false);
      router.refresh();
    }
  };

  if (confirmingCancel) {
    return (
      <div className="flex min-w-[12rem] flex-col gap-2" aria-live="polite">
        <p className="text-xs text-fg-muted">
          Cancel broadcast #{broadcastId}? Users already reached keep it; this can't be undone.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            className={buttonClasses("danger", undefined, "xs")}
            onClick={() => run(() => cancelAdminBroadcast(broadcastId))}
          >
            Yes, cancel
          </button>
          <button
            type="button"
            disabled={busy}
            className={buttonClasses("ghost", undefined, "xs")}
            onClick={() => setConfirmingCancel(false)}
          >
            Keep sending
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.canProcessNow ? (
        <button
          type="button"
          disabled={busy}
          className={buttonClasses("secondary", undefined, "sm")}
          onClick={processNow}
        >
          {processing ? "Processing…" : "Process now"}
        </button>
      ) : null}
      {actions.canResume ? (
        <button
          type="button"
          disabled={busy}
          className={buttonClasses("secondary", undefined, "sm")}
          onClick={() => run(() => resumeAdminBroadcast(broadcastId))}
        >
          Resume
        </button>
      ) : null}
      {actions.canCancel ? (
        <button
          type="button"
          disabled={busy}
          className={buttonClasses("ghost", undefined, "sm")}
          onClick={() => setConfirmingCancel(true)}
        >
          Cancel
        </button>
      ) : null}
      {progress && (processing || progress.status !== "processing") ? (
        <p className="w-full text-xs tabular-nums text-fg-muted" aria-live="polite">
          {progressLabel(progress.status)} — {formatNumber(progress.usersProcessed)} /{" "}
          {formatNumber(progress.totalUsers)} users
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
