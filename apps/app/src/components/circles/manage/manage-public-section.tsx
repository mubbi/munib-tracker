import type { CircleJoinMode, CircleVisibility } from "@munib-tracker/shared/circles";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { KhatmVisibilityFields } from "@/components/circles/khatm/khatm-visibility-fields";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { attempt } from "@/lib/attempt";
import { type CircleDetail, type UpdateCircleInput, updateCircle } from "@/lib/circles/api";
import { useCircleAuth, useCircleMutation } from "@/lib/circles/hooks";
import { manageCapabilities, manageFailureMessage } from "@/lib/circles/manage";
import { useToast } from "@/providers/toast-provider";

import { useRefreshCircles } from "./use-manage-action";

/**
 * "Who can find this group" (D90): the owner lists the khatm group publicly or
 * makes it private; any manager picks how people join. Each change saves at
 * once and shows what the server now holds; a refused change (e.g. a role
 * change meanwhile) puts the switch back and re-reads the circle.
 */
export function ManagePublicSection({
  circle,
  disabled,
}: {
  circle: CircleDetail;
  /** Offline: changes wait for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { isAccount } = useCircleAuth();
  const refresh = useRefreshCircles();
  const caps = manageCapabilities(circle.type, circle.myRole);
  const savedVisibility = circle.visibility ?? "private";
  const savedJoinMode = circle.joinMode ?? "instant";
  const [visibility, setVisibility] = useState<CircleVisibility>(savedVisibility);
  const [joinMode, setJoinMode] = useState<CircleJoinMode>(savedJoinMode);
  const save = useCircleMutation((token, input: UpdateCircleInput) =>
    updateCircle(token, circle.id, input),
  );

  // Saved here, or changed by another manager (poll / refetch).
  useEffect(() => setVisibility(savedVisibility), [savedVisibility]);
  useEffect(() => setJoinMode(savedJoinMode), [savedJoinMode]);

  const apply = async (input: UpdateCircleInput, rollback: () => void) => {
    const result = await attempt(() => save.mutateAsync(input));
    if (result.ok) {
      toast.success(t("khatmGroups.public.saved"));
      return;
    }
    rollback();
    refresh();
    toast.error(manageFailureMessage(t, result.error));
  };

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("khatmGroups.public.cardTitle")}
        icon={{ ios: "globe", android: "public", web: "public" }}
      />
      <Card style={styles.gap}>
        <KhatmVisibilityFields
          visibility={visibility}
          joinMode={joinMode}
          canSetVisibility={caps.canSetVisibility}
          canSetJoinMode={caps.canSetJoinMode}
          isAccount={isAccount}
          disabled={disabled || save.isPending}
          onVisibilityChange={(next) => {
            setVisibility(next);
            void apply({ visibility: next }, () => setVisibility(savedVisibility));
          }}
          onJoinModeChange={(next) => {
            setJoinMode(next);
            void apply({ joinMode: next }, () => setJoinMode(savedJoinMode));
          }}
        />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
});
