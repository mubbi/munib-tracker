import type { CircleJoinMode, CircleVisibility } from "@munib-tracker/shared/circles";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SwitchRow } from "@/components/ui/switch-row";
import { Spacing } from "@/constants/theme";

/**
 * "List this group publicly" + "How people join" (D90), shared by the create
 * form and the manage screen. Controlled: the parent owns the values and saves
 * them. Mirrors the server: only khatm group owners change visibility, going
 * public needs a linked account, and any manager picks the join mode (shown
 * only while the group is public — it means nothing for a private group).
 */
export function KhatmVisibilityFields({
  visibility,
  joinMode,
  onVisibilityChange,
  onJoinModeChange,
  canSetVisibility,
  canSetJoinMode,
  isAccount,
  disabled = false,
}: {
  visibility: CircleVisibility;
  joinMode: CircleJoinMode;
  onVisibilityChange: (next: CircleVisibility) => void;
  onJoinModeChange: (next: CircleJoinMode) => void;
  /** Owner only (server 403 otherwise). */
  canSetVisibility: boolean;
  canSetJoinMode: boolean;
  /** Guests can't go public (server: linked account). A public group can still go private. */
  isAccount: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const isPublic = visibility === "public";
  // A guest owner may still turn an already public group private, never the other way.
  const switchLocked = !canSetVisibility || (!isAccount && !isPublic);
  const note = !canSetVisibility
    ? t("khatmGroups.public.ownerOnly")
    : !isAccount && !isPublic
      ? t("khatmGroups.public.needsAccount")
      : null;

  return (
    <View style={styles.gap}>
      <SwitchRow
        title={t("khatmGroups.public.switchTitle")}
        subtitle={t("khatmGroups.public.switchHint")}
        value={isPublic}
        onValueChange={(on) => onVisibilityChange(on ? "public" : "private")}
        disabled={disabled || switchLocked}
      />
      {note ? (
        <ThemedText type="caption" themeColor="mutedForeground" testID="khatm-visibility-note">
          {note}
        </ThemedText>
      ) : null}
      {isPublic ? (
        <View style={styles.gap}>
          <ThemedText type="smallBold">{t("khatmGroups.public.joinModeLabel")}</ThemedText>
          <SegmentedControl<CircleJoinMode>
            options={[
              { id: "instant", label: t("khatmGroups.public.joinMode.instant") },
              { id: "approval", label: t("khatmGroups.public.joinMode.approval") },
            ]}
            value={joinMode}
            onChange={onJoinModeChange}
            disabled={disabled || !canSetJoinMode}
            accessibilityLabel={t("khatmGroups.public.joinModeLabel")}
          />
          <ThemedText type="caption" themeColor="mutedForeground">
            {t(`khatmGroups.public.joinModeHint.${joinMode}`)}
          </ThemedText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two },
});
