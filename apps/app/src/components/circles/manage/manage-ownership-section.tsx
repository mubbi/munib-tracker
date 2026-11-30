import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { OfferExpiry } from "@/components/circles/ownership/offer-expiry";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { useNow } from "@/hooks/use-now";
import {
  type CircleDetail,
  type CircleMember,
  cancelOwnershipTransfer,
  offerOwnershipTransfer,
} from "@/lib/circles/api";
import { useCircleAction, useCircleMutation } from "@/lib/circles/hooks";
import { typedConfirmationWord } from "@/lib/circles/manage";
import {
  ownershipFailureMessage,
  ownershipState,
  transferCandidates,
  transferConsequence,
} from "@/lib/circles/ownership";
import { useToast } from "@/providers/toast-provider";

import { memberName } from "./manage-members-section";
import { useManageAction, useRefreshCircles } from "./use-manage-action";

/**
 * Owner only: offer ownership to an adult member (typed-name confirmation that
 * spells out what changes), then a pending card with its expiry and Cancel.
 */
export function ManageOwnershipSection({
  circle,
  disabled,
}: {
  circle: CircleDetail;
  /** Offline: changes wait for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const now = useNow();
  const [picking, setPicking] = useState(false);
  const [target, setTarget] = useState<CircleMember | null>(null);
  const action = useManageAction({ ownership: true });
  const refresh = useRefreshCircles();
  const offer = useCircleMutation((token, memberId: string) =>
    offerOwnershipTransfer(token, circle.id, memberId),
  );
  const cancel = useCircleAction((token) => cancelOwnershipTransfer(token, circle.id));

  const unnamed = t("circles.manage.members.unnamed");
  const state = ownershipState(circle, now.getTime());
  const candidates = transferCandidates(circle);
  const separator = t("circles.manage.members.listSeparator");

  const onCancel = async () => {
    try {
      await cancel.mutateAsync();
      toast.success(t("circles.ownership.cancelled"));
    } catch (error) {
      toast.error(ownershipFailureMessage(t, error));
      refresh();
    }
  };

  const targetName = target ? memberName(target, unnamed) : "";
  const typed = target
    ? typedConfirmationWord(target, t("circles.ownership.typeFallbackWord"))
    : null;
  const consequence = target
    ? transferConsequence(circle.type, circle.members, targetName, separator)
    : null;

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("circles.ownership.title")}
        icon={{ ios: "key.fill", android: "key", web: "key" }}
      />
      {state.kind === "offered" && !state.expired ? (
        <Card style={styles.gap} testID="ownership-pending">
          <ThemedText type="smallBold">
            {t("circles.ownership.pendingTitle", {
              name: state.target ? memberName(state.target, unnamed) : unnamed,
            })}
          </ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("circles.ownership.pendingBody")}
          </ThemedText>
          <OfferExpiry expiresAt={state.expiresAt} now={now} />
          <Button
            size="sm"
            variant="secondary"
            label={t("circles.ownership.cancel")}
            accessibilityHint={t("circles.ownership.cancelHint")}
            loading={cancel.isPending}
            disabled={disabled}
            onPress={() => void onCancel()}
          />
        </Card>
      ) : (
        <Card style={styles.gap}>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("circles.ownership.intro")}
          </ThemedText>
          {state.kind === "offered" ? (
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("circles.ownership.lastOfferExpired")}
            </ThemedText>
          ) : null}
          {candidates.length === 0 ? (
            <ThemedText type="small" themeColor="mutedForeground">
              {t("circles.ownership.noCandidates")}
            </ThemedText>
          ) : picking ? (
            <View style={styles.gap} testID="ownership-candidates">
              <ThemedText type="smallBold">{t("circles.ownership.pickTitle")}</ThemedText>
              {candidates.map((member, index) => {
                const name = memberName(member, unnamed);
                return (
                  <Fragment key={member.memberId}>
                    {index > 0 ? <Divider /> : null}
                    <View style={styles.row}>
                      <ThemedText type="small" style={styles.name}>
                        {name}
                      </ThemedText>
                      <Button
                        size="sm"
                        variant="secondary"
                        label={t("circles.ownership.choose")}
                        accessibilityHint={t("circles.ownership.chooseHint", { name })}
                        disabled={disabled}
                        onPress={() => setTarget(member)}
                      />
                    </View>
                  </Fragment>
                );
              })}
              <Button
                size="sm"
                variant="ghost"
                label={t("common.cancel")}
                onPress={() => setPicking(false)}
              />
            </View>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              label={t("circles.ownership.transfer")}
              accessibilityHint={t("circles.ownership.transferHint")}
              disabled={disabled}
              onPress={() => setPicking(true)}
            />
          )}
        </Card>
      )}
      <ConfirmDialog
        visible={target != null}
        title={t("circles.ownership.confirmTitle", { name: targetName })}
        message={consequence ? t(consequence.key, consequence.params) : undefined}
        confirmLabel={t("circles.ownership.confirmButton")}
        confirmWord={typed?.word}
        confirmWordMatch="loose"
        confirmWordLabel={
          typed
            ? typed.isName
              ? t("circles.manage.members.confirm.typeName", { name: typed.word })
              : t("circles.manage.members.confirm.typeFallback", { word: typed.word })
            : undefined
        }
        confirmWordHint={typed ? t("circles.manage.members.confirm.typeHint") : undefined}
        errorMessage={action.errorMessage}
        onConfirm={async () => {
          if (!target) return;
          const memberId = target.memberId;
          await action.run(() => offer.mutateAsync(memberId));
          setPicking(false);
          toast.success(t("circles.ownership.offered"));
        }}
        onClose={() => setTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  name: { flex: 1, minWidth: 0 },
});
