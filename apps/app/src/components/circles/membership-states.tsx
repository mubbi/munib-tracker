import { QueryClientContext, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useCallback, useContext, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { CircleRetryCard } from "@/components/circles/query-state";
import { EmptyState } from "@/components/ui/empty-state";
import { type CircleSummary, circleErrorStatus, isNotCircleMemberError } from "@/lib/circles/api";
import { circleKeys, useCircleAuth } from "@/lib/circles/hooks";

/**
 * Drops a circle the user is no longer in from the cached circle list (then
 * re-reads it) so the hub and the family / partner pickers stop offering it.
 */
export function useForgetCircle(circleId: string): () => void {
  const queryClient = useQueryClient();
  const { userId } = useCircleAuth();
  return useCallback(() => {
    queryClient.setQueryData<CircleSummary[]>(circleKeys.list(userId), (list) =>
      list?.filter((circle) => circle.id !== circleId),
    );
    void queryClient.invalidateQueries({ queryKey: circleKeys.list(userId) });
  }, [queryClient, userId, circleId]);
}

/**
 * "You're no longer in this circle" (removed, or left on another device):
 * one action back to the circles list. The circle leaves the cached lists when
 * the person goes back (or leaves the screen), not while they read this.
 */
export function CircleRemovedState({ circleId }: { circleId: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const forget = useForgetCircle(circleId);

  // Leaving the screen any other way (back gesture, tab) also cleans the cache.
  useEffect(() => forget, [forget]);

  return (
    <EmptyState
      icon={{
        ios: "person.crop.circle.badge.xmark",
        android: "person_off",
        web: "person_off",
      }}
      title={t("circles.removed.title")}
      description={t("circles.removed.body")}
      actionLabel={t("circles.removed.back")}
      actionPreferredFocus
      onAction={() => {
        forget();
        router.dismissTo("/circles");
      }}
    />
  );
}

/**
 * Whether `error` means "you're no longer in this circle": `NOT_A_MEMBER`, or a
 * plain 404 (a former member after the retention purge) for a circle this
 * device had cached — its detail was loaded before (`hadData`) or it is in a
 * cached circle list. A never-member's plain 404 stays a normal failure.
 */
export function useIsRemovedFromCircle(circleId: string, error: unknown, hadData = false): boolean {
  // Context read (not `useQueryClient`): views rendered without a provider just skip the list check.
  const queryClient = useContext(QueryClientContext);
  if (isNotCircleMemberError(error)) return true;
  if (circleErrorStatus(error) !== 404) return false;
  if (hadData) return true;
  const lists = queryClient?.getQueriesData<CircleSummary[]>({
    predicate: (query) => query.queryKey[0] === "circles" && query.queryKey[2] === "list",
  });
  return (lists ?? []).some(([, list]) => list?.some((circle) => circle.id === circleId) ?? false);
}

/**
 * A failed circle-detail read: the "no longer in this circle" state for a
 * former member, otherwise the usual Try again card.
 */
export function CircleDetailError({
  circleId,
  error,
  membershipError,
  hadData,
  message,
  retryLabel,
  onRetry,
}: {
  circleId: string;
  error: unknown;
  /** The failure that decides membership, when `error` may come from another read. */
  membershipError?: unknown;
  /** The detail had loaded before this failure (a 404 then means you were removed). */
  hadData?: boolean;
  message?: string;
  retryLabel?: string;
  onRetry: () => void;
}) {
  const removed = useIsRemovedFromCircle(
    circleId,
    membershipError === undefined ? error : membershipError,
    hadData,
  );
  if (removed) return <CircleRemovedState circleId={circleId} />;
  return (
    <CircleRetryCard message={message} error={error} retryLabel={retryLabel} onRetry={onRetry} />
  );
}
