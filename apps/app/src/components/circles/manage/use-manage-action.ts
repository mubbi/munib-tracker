import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { circleKeys, useCircleAuth } from "@/lib/circles/hooks";
import { classifyManageError, manageErrorKey, manageErrorNeedsRefresh } from "@/lib/circles/manage";
import { ownershipErrorKey } from "@/lib/circles/ownership";

/**
 * A failure already explained by a specific message: rethrown in place of the
 * server's error so `ConfirmDialog` shows that message (it would otherwise
 * read a 429 as "server trouble").
 */
class ExplainedFailure extends Error {
  constructor(readonly original: unknown) {
    super("explained circle action failure");
    this.name = "ExplainedFailure";
  }
}

/** Re-read every circles query (after a refused action: someone changed the circle). */
export function useRefreshCircles(): () => void {
  const queryClient = useQueryClient();
  const { userId } = useCircleAuth();
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: circleKeys.root(userId) });
  }, [queryClient, userId]);
}

/**
 * Runs one confirmed manage action for a `ConfirmDialog`: on failure it picks
 * the inline message (`errorMessage`) — the ownership-transfer `code`s
 * (`ownershipErrorKey`, incl. the 429 offer limit with `{ ownership: true }`),
 * else the 4xx manage reason; the dialog shows its needs-internet / server line
 * itself — re-reads the circle when the failure means someone else changed it
 * meanwhile (403 / 404 / 409 / 410 / 400), and rethrows so the dialog stays open
 * with the error. Success invalidation is the mutation's own (`useCircleMutation`).
 */
export function useManageAction(options: { ownership?: boolean } = {}): {
  run: (fn: () => Promise<unknown>) => Promise<void>;
  errorMessage: string | undefined;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { userId } = useCircleAuth();
  const ownership = options.ownership === true;
  const [errorKey, setErrorKey] = useState<string | undefined>(undefined);

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setErrorKey(undefined);
      try {
        await fn();
      } catch (error) {
        const kind = classifyManageError(error);
        if (manageErrorNeedsRefresh(kind)) {
          void queryClient.invalidateQueries({ queryKey: circleKeys.root(userId) });
        }
        const specific = ownershipErrorKey(error, { rateLimit: ownership });
        if (specific) {
          setErrorKey(specific);
          throw new ExplainedFailure(error);
        }
        // Offline / server failures read the shared line inside the dialog.
        setErrorKey(kind === "offline" || kind === "server" ? undefined : manageErrorKey(kind));
        throw error;
      }
    },
    [queryClient, userId, ownership],
  );

  return { run, errorMessage: errorKey ? t(errorKey) : undefined };
}
