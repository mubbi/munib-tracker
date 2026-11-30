import { EXCUSED_REASONS, type ExcusedReason } from "@munib-tracker/shared/types";
import { type Href, useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { BloodPeriodStatus } from "@/components/excused/blood-period-status";
import { ThemedText } from "@/components/themed-text";
import { TravelModeSheet } from "@/components/travel/travel-mode-sheet";
import { Button } from "@/components/ui/button";
import { IconWell } from "@/components/ui/icon-well";
import { PressableScale } from "@/components/ui/pressable-scale";
import { SectionHeader } from "@/components/ui/section-header";
import { Sheet } from "@/components/ui/sheet";
import { BorderWidth, Control, IconSize, Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import { useChevronForward } from "@/lib/rtl";
import { useDayExcused, useTrackerActions } from "@/stores/tracker-store";

/** Keep routes local — importing excused-guide content would pull guide copy into home `__common`. */
const EXCUSED_GUIDE_ROUTES: Record<ExcusedReason, Href> = {
  hayd: "/hayd",
  // Nifas lives in the hayd guide (start button + nifas section).
  nifas: "/hayd",
  sick: "/sick",
  travel: "/travel",
};

const EXCUSED_REASON_ICONS: Record<ExcusedReason, SymbolViewProps["name"]> = {
  hayd: { ios: "drop.fill", android: "water_drop", web: "water_drop" },
  nifas: { ios: "figure.and.child.holdinghands", android: "child_care", web: "child_care" },
  sick: { ios: "cross.case.fill", android: "medical_services", web: "medical_services" },
  travel: { ios: "airplane", android: "flight", web: "flight" },
};

type ExcusedDayPickerProps = {
  /** Inline sits inside another card; section renders its own title row. */
  variant?: "inline" | "section";
  /** Controlled excused state (e.g. calendar day view for a specific date). */
  excusedReason?: ExcusedReason | null;
  onExcusedChange?: (reason: ExcusedReason | null) => void;
};

export function ExcusedDayPicker({
  variant = "section",
  excusedReason: excusedReasonProp,
  onExcusedChange,
}: ExcusedDayPickerProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors, tokens } = useThemeTokens();
  const storeExcusedReason = useDayExcused();
  const { setDayExcused } = useTrackerActions();
  const controlled = onExcusedChange != null;
  const excusedReason = controlled ? (excusedReasonProp ?? null) : storeExcusedReason;
  // Controlled (calendar) travel asks the same two qasr questions as `/travel` (§4.1.4).
  const [travelSheetOpen, setTravelSheetOpen] = useState(false);

  const handleChipPress = (reason: ExcusedReason, active: boolean) => {
    if (active) {
      if (controlled) {
        onExcusedChange(null);
      } else {
        void setDayExcused(null);
      }
      return;
    }
    if (controlled) {
      if (reason === "travel") {
        setTravelSheetOpen(true);
        return;
      }
      onExcusedChange(reason);
      return;
    }
    router.push(EXCUSED_GUIDE_ROUTES[reason]);
  };

  const chips = (
    <View style={styles.row}>
      {EXCUSED_REASONS.map((reason) => {
        const active = excusedReason === reason;
        // Text / glyph on the soft fill use the AA `onSoft` tone, not the raw hue.
        const tint = active ? tokens.status.info.onSoft : colors.mutedForeground;
        return (
          <PressableScale
            key={reason}
            haptic="selection"
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={t(`tracker.excusedReason.${reason}`)}
            onPress={() => handleChipPress(reason, active)}
            style={[
              styles.chip,
              {
                backgroundColor: active ? tokens.status.info.soft : colors.muted,
                // TV: selected keeps the soft fill + check glyph; a hairline edge so
                // it never reads like the D-pad focus ring.
                borderColor: active
                  ? isTV()
                    ? tokens.hairline
                    : tokens.status.info.color
                  : "transparent",
                ...(isTV() ? { borderWidth: BorderWidth.hairline } : null),
              },
            ]}
          >
            {active ? (
              <View style={styles.chipCheck}>
                <SymbolView
                  name={{
                    ios: "checkmark.circle.fill",
                    android: "check_circle",
                    web: "check_circle",
                  }}
                  size={16}
                  tintColor={tokens.status.info.color}
                />
              </View>
            ) : null}
            <View style={styles.chipContent}>
              <SymbolView name={EXCUSED_REASON_ICONS[reason]} size={18} tintColor={tint} />
              <ThemedText
                weight="bold"
                type="caption"
                style={[styles.chipLabel, { color: tint }]}
                numberOfLines={1}
              >
                {t(`tracker.excusedReason.${reason}`)}
              </ThemedText>
            </View>
          </PressableScale>
        );
      })}
    </View>
  );

  const hint = (
    <ThemedText
      type="caption"
      themeColor="mutedForeground"
      style={variant === "section" ? styles.sectionHint : undefined}
    >
      {excusedReason ? t("tracker.excusedActive") : t("tracker.excusedHint")}
    </ThemedText>
  );

  const travelSheet = controlled ? (
    <TravelModeSheet
      visible={travelSheetOpen}
      onClose={() => setTravelSheetOpen(false)}
      onConfirm={() => {
        setTravelSheetOpen(false);
        onExcusedChange?.("travel");
      }}
    />
  ) : null;

  if (variant === "inline") {
    return (
      <View style={[styles.inline, { borderTopColor: colors.border }]}>
        <ThemedText type="smallBold">{t("tracker.excusedTitle")}</ThemedText>
        {hint}
        {chips}
        {/* Hayd / nifas day counter + prompts — only for today's tracker (uncontrolled). */}
        {controlled ? null : <BloodPeriodStatus />}
        {travelSheet}
      </View>
    );
  }

  return (
    <>
      <SectionHeader
        title={t("tracker.excusedTitle")}
        icon={{ ios: "pause.circle.fill", android: "pause_circle", web: "pause_circle" }}
      />
      {hint}
      {chips}
      {/* Hayd / nifas day counter + prompts — only for today's tracker (uncontrolled). */}
      {controlled ? null : <BloodPeriodStatus />}
      {travelSheet}
    </>
  );
}

const PAUSE_ICON: SymbolViewProps["name"] = {
  ios: "pause.circle.fill",
  android: "pause_circle",
  web: "pause_circle",
};

/**
 * Home's one-row excused day: a short hint plus a "Choose" button that opens the
 * four reasons in a bottom sheet (each opens its guide to start the period). While
 * a period is on, the row names it and offers Resume; the hayd / nifas counter and
 * prompts stay right under it. Most days nobody needs the reasons, so they stay
 * one tap away instead of taking a row of tiles on every home visit.
 */
export function ExcusedDayCompact() {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors, tokens } = useThemeTokens();
  const excusedReason = useDayExcused();
  const { setDayExcused } = useTrackerActions();
  const [sheetOpen, setSheetOpen] = useState(false);
  const forward = useChevronForward();

  const tile = [styles.compactRow, { backgroundColor: colors.muted, borderColor: tokens.hairline }];

  if (excusedReason) {
    const reasonLabel = t(`tracker.excusedReason.${excusedReason}`);
    return (
      <View style={styles.compact}>
        <View style={tile}>
          <IconWell
            icon={EXCUSED_REASON_ICONS[excusedReason]}
            size={IconSize.lg}
            well={40}
            tint={tokens.status.info.color}
            background={tokens.status.info.soft}
          />
          <View style={styles.compactCopy}>
            <ThemedText type="caption" themeColor="mutedForeground" numberOfLines={1}>
              {t("tracker.excusedTitle")}
            </ThemedText>
            <ThemedText type="smallBold" numberOfLines={1}>
              {reasonLabel}
            </ThemedText>
          </View>
          <Button
            label={t("tracker.excusedResume")}
            size="sm"
            variant="secondary"
            accessibilityHint={t("tracker.excusedActive")}
            onPress={() => void setDayExcused(null)}
          />
        </View>
        <BloodPeriodStatus />
      </View>
    );
  }

  return (
    <View style={styles.compact}>
      <PressableScale
        haptic="selection"
        scaleTo={0.98}
        accessibilityRole="button"
        accessibilityLabel={t("tracker.excusedTitle")}
        accessibilityHint={t("tracker.excusedChooseA11y")}
        onPress={() => setSheetOpen(true)}
        style={tile}
      >
        <IconWell
          icon={PAUSE_ICON}
          size={IconSize.lg}
          well={40}
          tint={colors.mutedForeground}
          background={colors.card}
        />
        <View style={styles.compactCopy}>
          <ThemedText type="smallBold" numberOfLines={1}>
            {t("tracker.excusedTitle")}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground" numberOfLines={2}>
            {t("tracker.excusedShortHint")}
          </ThemedText>
        </View>
        <View style={[styles.chooseChip, { backgroundColor: colors.card }]}>
          <ThemedText type="caption" weight="bold" numberOfLines={1}>
            {t("tracker.excusedChoose")}
          </ThemedText>
          <SymbolView
            name={{ ios: "chevron.down", android: "expand_more", web: "expand_more" }}
            size={IconSize.sm}
            tintColor={colors.mutedForeground}
          />
        </View>
      </PressableScale>

      <Sheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        variant="bottom"
        title={t("tracker.excusedTitle")}
        solid
      >
        <View style={styles.sheetBody}>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("tracker.excusedHint")}
          </ThemedText>
          <View style={styles.sheetList}>
            {EXCUSED_REASONS.map((reason) => (
              <PressableScale
                key={reason}
                haptic="selection"
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityLabel={t(`tracker.excusedReason.${reason}`)}
                onPress={() => {
                  setSheetOpen(false);
                  router.push(EXCUSED_GUIDE_ROUTES[reason]);
                }}
                style={[styles.sheetRow, { backgroundColor: colors.muted }]}
              >
                <IconWell
                  icon={EXCUSED_REASON_ICONS[reason]}
                  size={IconSize.lg}
                  well={40}
                  tint={tokens.status.info.color}
                  background={tokens.status.info.soft}
                />
                <ThemedText weight="medium" style={styles.sheetRowLabel} numberOfLines={1}>
                  {t(`tracker.excusedReason.${reason}`)}
                </ThemedText>
                <SymbolView name={forward} size={IconSize.md} tintColor={colors.mutedForeground} />
              </PressableScale>
            ))}
          </View>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  compact: {
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  compactCopy: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  chooseChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.twoHalf,
    borderRadius: Radius.pill,
  },
  sheetBody: {
    gap: Spacing.three,
  },
  sheetList: {
    gap: Spacing.two,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    minHeight: Control.row,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
  sheetRowLabel: {
    flex: 1,
    minWidth: 0,
  },
  inline: {
    gap: Spacing.two,
    marginTop: Spacing.three,
    paddingTop: Spacing.three,
    borderTopWidth: BorderWidth.hairline,
  },
  sectionHint: {
    marginTop: Spacing.two,
    marginBottom: Spacing.three,
  },
  row: {
    flexDirection: "row",
    gap: Spacing.two,
    width: "100%",
  },
  chip: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.twoHalf,
    paddingHorizontal: Spacing.one,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thick,
    minHeight: 64,
  },
  chipCheck: {
    position: "absolute",
    top: Spacing.one,
    end: Spacing.one,
  },
  chipContent: {
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.one,
    width: "100%",
  },
  chipLabel: {
    textAlign: "center",
  },
});
