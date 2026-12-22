import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { CircleRetryCard } from "@/components/circles/query-state";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { SectionHeader } from "@/components/ui/section-header";
import { SkeletonPlaceholder } from "@/components/ui/skeleton";
import { Spacing } from "@/constants/theme";
import { attempt } from "@/lib/attempt";
import { decideJoinRequest } from "@/lib/circles/api";
import { useCircleMutation, useJoinRequests } from "@/lib/circles/hooks";
import { classifyManageError, manageErrorNeedsRefresh } from "@/lib/circles/manage";
import { requestFailureMessage } from "@/lib/request-error";
import { useToast } from "@/providers/toast-provider";

import { useRefreshCircles } from "./use-manage-action";

/** Anchor the group screen's "Review requests" banner scrolls / links to. */
export const JOIN_REQUESTS_SECTION_ID = "join-requests";

/**
 * "Requests to join" (D90): managers of an ask-to-join public khatm accept
 * (the person is admitted like any join — caps and round-robin dealing apply)
 * or decline. Oldest first, as the server lists them. Only display names are
 * shown: the person chose that name for this group.
 */
export function ManageJoinRequestsSection({
  circleId,
  disabled,
}: {
  circleId: string;
  /** Offline: deciding waits for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefreshCircles();
  const requests = useJoinRequests(circleId);
  const decide = useCircleMutation((token, vars: { requestId: string; accept: boolean }) =>
    decideJoinRequest(token, circleId, vars.requestId, vars.accept),
  );
  const list = requests.data ?? [];
  const unnamed = t("circles.manage.members.unnamed");

  const onDecide = async (requestId: string, accept: boolean) => {
    const result = await attempt(() => decide.mutateAsync({ requestId, accept }));
    if (result.ok) {
      toast.success(t(accept ? "khatmGroups.requests.accepted" : "khatmGroups.requests.declined"));
      return;
    }
    const kind = classifyManageError(result.error);
    // Decided by another manager, the group filled up, or the person withdrew.
    if (manageErrorNeedsRefresh(kind)) refresh();
    toast.error(
      kind === "offline" || kind === "server"
        ? requestFailureMessage(t, result.error)
        : t("khatmGroups.requests.error"),
    );
  };

  return (
    <View style={styles.section} testID={JOIN_REQUESTS_SECTION_ID}>
      <SectionHeader
        title={t("khatmGroups.requests.title")}
        icon={{ ios: "person.badge.plus", android: "person_add", web: "person_add" }}
      />
      {requests.isError && !requests.data ? (
        // A failed read is never "No requests waiting".
        <CircleRetryCard
          error={requests.error}
          retryLabel={t("circles.common.retry")}
          onRetry={() => void requests.refetch()}
        />
      ) : requests.isLoading ? (
        <SkeletonPlaceholder preset="card" />
      ) : list.length === 0 ? (
        <Card>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("khatmGroups.requests.empty")}
          </ThemedText>
        </Card>
      ) : (
        <Card style={styles.gap}>
          {list.map((request, index) => {
            const name = request.displayName?.trim() || unnamed;
            const busy = decide.isPending && decide.variables?.requestId === request.id;
            return (
              <Fragment key={request.id}>
                {index > 0 ? <Divider /> : null}
                <View style={styles.row} testID={`join-request-${request.id}`}>
                  <ThemedText type="smallBold" style={styles.name}>
                    {name}
                  </ThemedText>
                  <View style={styles.actions}>
                    <Button
                      size="sm"
                      label={t("khatmGroups.requests.accept")}
                      accessibilityHint={name}
                      loading={busy && decide.variables?.accept === true}
                      disabled={disabled || decide.isPending}
                      onPress={() => void onDecide(request.id, true)}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      label={t("khatmGroups.requests.decline")}
                      accessibilityHint={name}
                      loading={busy && decide.variables?.accept === false}
                      disabled={disabled || decide.isPending}
                      onPress={() => void onDecide(request.id, false)}
                    />
                  </View>
                </View>
              </Fragment>
            );
          })}
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
  row: { gap: Spacing.two },
  name: { flexShrink: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
});
