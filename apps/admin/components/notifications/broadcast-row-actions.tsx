"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { buttonClasses } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action-errors";
import { cancelAdminBroadcast, resumeAdminBroadcast } from "@/lib/actions/broadcasts";
import type { AdminBroadcastRow } from "@/lib/queries/broadcasts";

type BroadcastRowActionsProps = {
  broadcast: AdminBroadcastRow;
};

export function BroadcastRowActions({ broadcast }: BroadcastRowActionsProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canCancel =
    broadcast.status === "pending" ||
    broadcast.status === "scheduled" ||
    broadcast.status === "processing";
  const canResume =
    broadcast.status === "failed" ||
    (broadcast.status === "processing" &&
      broadcast.totalUsers != null &&
      broadcast.usersProcessed < broadcast.totalUsers);

  if (!canCancel && !canResume) return null;

  const run = (action: () => Promise<ActionResult<null>>) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setError(result.error);
      } catch {
        // Unexpected server error — production hides its message anyway.
        setError("Something went wrong. Please try again.");
      }
      router.refresh();
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canResume ? (
        <button
          type="button"
          disabled={pending}
          className={buttonClasses("secondary", undefined, "sm")}
          onClick={() => run(() => resumeAdminBroadcast(broadcast.id))}
        >
          Resume
        </button>
      ) : null}
      {canCancel ? (
        <button
          type="button"
          disabled={pending}
          className={buttonClasses("ghost", undefined, "sm")}
          onClick={() => run(() => cancelAdminBroadcast(broadcast.id))}
        >
          Cancel
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
