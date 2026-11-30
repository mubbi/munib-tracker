import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { CircleRetryCard } from "@/components/circles/query-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContentState } from "@/components/ui/content-state";
import { Divider } from "@/components/ui/divider";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { type Invite, revokeInvite } from "@/lib/circles/api";
import { useCircleInvites, useCircleMutation } from "@/lib/circles/hooks";
import { formatDisplayDateTime } from "@/lib/time";
import { useToast } from "@/providers/toast-provider";
import { useLocation } from "@/stores/location-store";
import { usePreferences } from "@/stores/preferences-store";

import { useManageAction } from "./use-manage-action";

/**
 * Live (unused, unexpired, not revoked) invites — managers see every one
 * (`GET …/invites`) and may revoke any (`DELETE …/invites/:id`). The code itself
 * is never listed: the server stores it hashed and returns it only once.
 */
export function ManageInvitesSection({
  circleId,
  disabled,
}: {
  circleId: string;
  /** Offline: revoking waits for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const prefs = usePreferences();
  const location = useLocation();
  const invites = useCircleInvites(circleId);
  const [revoking, setRevoking] = useState<Invite | null>(null);
  const action = useManageAction();
  const revoke = useCircleMutation((token, inviteId: string) =>
    revokeInvite(token, circleId, inviteId),
  );
  const list = invites.data ?? [];

  const when = (iso: string) =>
    formatDisplayDateTime(
      new Date(iso),
      prefs.timeFormat,
      prefs.locale,
      location.timeZone,
      prefs.defaultCalendar,
    );

  const onConfirm = async () => {
    if (!revoking) return;
    const id = revoking.id;
    await action.run(() => revoke.mutateAsync(id));
    toast.success(t("circles.manage.invites.revoked"));
  };

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("circles.manage.invites.title")}
        subtitle={t("circles.manage.invites.subtitle")}
        icon={{ ios: "envelope.fill", android: "mail", web: "mail" }}
      />
      {invites.isError && !invites.data ? (
        // A failed read is never "No pending invites".
        <CircleRetryCard
          message={t("circles.manage.invites.loadError")}
          retryLabel={t("circles.common.retry")}
          onRetry={() => void invites.refetch()}
        />
      ) : (
        <ContentState
          status={invites.isLoading ? "loading" : list.length === 0 ? "empty" : "ready"}
          skeletonCount={2}
          loadingLabel={t("circles.manage.invites.loading")}
          empty={{
            icon: { ios: "envelope", android: "mail", web: "mail" },
            title: t("circles.manage.invites.emptyTitle"),
            description: t("circles.manage.invites.emptyBody"),
          }}
        >
          <Card style={styles.gap}>
            {list.map((invite, index) => {
              const role = t(`circles.manage.invites.role.${invite.role}`);
              return (
                <Fragment key={invite.id}>
                  {index > 0 ? <Divider /> : null}
                  <View style={styles.row} testID={`manage-invite-${invite.id}`}>
                    <View style={styles.text}>
                      <ThemedText type="smallBold">{role}</ThemedText>
                      <ThemedText type="caption" themeColor="mutedForeground">
                        {[
                          t("circles.manage.invites.uses", {
                            used: invite.uses,
                            max: invite.maxUses,
                          }),
                          t("circles.manage.invites.expires", { when: when(invite.expiresAt) }),
                        ].join(" · ")}
                      </ThemedText>
                    </View>
                    <Button
                      size="sm"
                      variant="ghost"
                      label={t("circles.manage.invites.revoke")}
                      accessibilityHint={t("circles.manage.invites.revokeHint")}
                      disabled={disabled}
                      onPress={() => setRevoking(invite)}
                    />
                  </View>
                </Fragment>
              );
            })}
          </Card>
        </ContentState>
      )}
      <ConfirmDialog
        visible={revoking != null}
        title={t("circles.manage.invites.confirmTitle")}
        message={t("circles.manage.invites.confirmBody")}
        confirmLabel={t("circles.manage.invites.confirmButton")}
        destructive
        errorMessage={action.errorMessage}
        onConfirm={onConfirm}
        onClose={() => setRevoking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  text: { flex: 1, minWidth: 0, gap: Spacing.half },
});
