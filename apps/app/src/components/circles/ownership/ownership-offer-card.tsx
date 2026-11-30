import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { useManageAction, useRefreshCircles } from "@/components/circles/manage/use-manage-action";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { useNow } from "@/hooks/use-now";
import { type CircleDetail, respondToOwnershipTransfer } from "@/lib/circles/api";
import { useCircleMutation } from "@/lib/circles/hooks";
import { offerConsequence, ownershipFailureMessage, ownershipState } from "@/lib/circles/ownership";
import { isTV } from "@/lib/platform/is-tv";
import { useToast } from "@/providers/toast-provider";

import { OfferExpiry } from "./offer-expiry";

/**
 * Shown to the member an ownership offer is for (family, partner and group
 * khatm screens; the inbox "Become a circle owner?" row opens the same screen).
 * It says what accepting means (the children's data, by name, for a family),
 * asks for confirmation before accepting, and declines in one tap. A refusal
 * (expired, withdrawn, already answered) is explained and the circle re-read.
 * TV stays read-only.
 */
export function OwnershipOfferCard({ circle }: { circle: CircleDetail }) {
  const { t } = useTranslation();
  const toast = useToast();
  const now = useNow();
  const refresh = useRefreshCircles();
  const [confirming, setConfirming] = useState(false);
  const action = useManageAction({ ownership: true });
  const respond = useCircleMutation((token, response: "accept" | "decline") =>
    respondToOwnershipTransfer(token, circle.id, response),
  );

  const state = ownershipState(circle, now.getTime());
  if (state.kind !== "offeredToMe" || isTV()) return null;

  const ownerName = state.from?.displayName?.trim() || t("circles.ownership.ownerFallback");
  const consequence = offerConsequence(
    circle.type,
    circle.members,
    ownerName,
    t("circles.manage.members.listSeparator"),
  );

  const decline = async () => {
    try {
      await respond.mutateAsync("decline");
      toast.success(t("circles.ownership.declined"));
    } catch (error) {
      toast.error(ownershipFailureMessage(t, error));
      refresh();
    }
  };

  return (
    <Card style={styles.card} testID="ownership-offer-card">
      <SectionHeader
        title={t("circles.ownership.offerTitle")}
        icon={{ ios: "key.fill", android: "key", web: "key" }}
      />
      {state.expired ? (
        <ThemedText type="small" themeColor="mutedForeground">
          {t("circles.ownership.offerExpired")}
        </ThemedText>
      ) : (
        <>
          <ThemedText type="small">{t(consequence.key, consequence.params)}</ThemedText>
          <OfferExpiry expiresAt={state.expiresAt} now={now} />
          <View style={styles.actions}>
            <Button
              label={t("circles.ownership.accept")}
              accessibilityHint={t("circles.ownership.acceptHint")}
              disabled={respond.isPending}
              onPress={() => setConfirming(true)}
            />
            <Button
              variant="ghost"
              label={t("circles.ownership.decline")}
              accessibilityHint={t("circles.ownership.declineHint")}
              loading={respond.isPending && !confirming}
              onPress={() => void decline()}
            />
          </View>
        </>
      )}
      <ConfirmDialog
        visible={confirming}
        title={t("circles.ownership.acceptTitle", { circle: circle.name })}
        message={t(consequence.key, consequence.params)}
        confirmLabel={t("circles.ownership.acceptButton")}
        errorMessage={action.errorMessage}
        onConfirm={async () => {
          await action.run(() => respond.mutateAsync("accept"));
          toast.success(t("circles.ownership.accepted"));
        }}
        onClose={() => setConfirming(false)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
});
