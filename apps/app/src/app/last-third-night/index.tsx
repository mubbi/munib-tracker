import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { HadithExcerptCard } from "@/components/hadith/hadith-excerpt-card";
import { NightTimeline } from "@/components/night-timeline";
import { ScreenLayout } from "@/components/screen-layout";
import { ToolSeo } from "@/components/seo/tool-seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconWell } from "@/components/ui/icon-well";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Sheet } from "@/components/ui/sheet";
import { Stagger } from "@/components/ui/stagger";
import { WallClockPicker, type WallClockValue } from "@/components/ui/wall-clock-picker";
import { BorderWidth, Breakpoints, Control, Radius, Spacing, withAlpha } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useNow } from "@/hooks/use-now";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useTimeFormat } from "@/hooks/use-time-format";
import { tTv } from "@/lib/i18n/t-tv";
import { locationCalcExtras, type StoredLocation } from "@/lib/location";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import {
  computeNightDividers,
  detectNightPrayerBounds,
  formatDuration,
  formatPrayerTime,
  PRAYER_TIME_UNAVAILABLE,
  resolveNightBoundsForNow,
} from "@/lib/prayer-times";
import { useArrowForward } from "@/lib/rtl";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { formatDisplayHhMm } from "@/lib/time";
import { useLocation } from "@/stores/location-store";

/** Abu Huraira — Allah descends in the last third of the night (Sahih al-Bukhari 1145). */
const LAST_THIRD_HADITH_ID = "bukhari:1145";

type EditField = "maghrib" | "fajr";

/** Picker start for a time that was not detected — never stored or shown on its own. */
const PICKER_START: WallClockValue = { hour: 0, minute: 0 };

type DetectedNight = {
  maghrib: WallClockValue;
  fajr: WallClockValue;
  maghribAt: Date;
  fajrAt: Date;
};

/** `null` when tonight has no Maghrib or no Fajr here (polar day / night). */
function detectTimes(location: StoredLocation): DetectedNight | null {
  return detectNightPrayerBounds(
    { latitude: location.latitude, longitude: location.longitude },
    new Date(),
    location.method,
    location.madhab,
    locationCalcExtras(location),
    location.timeZone,
  );
}

export default function LastThirdNightScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const timeFormat = useTimeFormat();
  const location = useLocation();
  const now = useNow();
  const forwardIcon = useArrowForward();
  const { width } = useWindowDimensions();
  /** Desktop / wide web: night timeline + hadith as main column, time controls aside. */
  const twoPane = !isTV() && width >= Breakpoints.wide;

  const [seed] = useState(() => detectTimes(location));
  // `null` = not detected (no Maghrib / Fajr here tonight) and not entered yet:
  // shown as unavailable, never seeded with a made-up time.
  const [maghrib, setMaghrib] = useState<WallClockValue | null>(seed?.maghrib ?? null);
  const [fajr, setFajr] = useState<WallClockValue | null>(seed?.fajr ?? null);
  /** Absolute Maghrib→Fajr from prayer calc; cleared when the user edits wall clocks. */
  const [prayerBounds, setPrayerBounds] = useState<{ maghribAt: Date; fajrAt: Date } | null>(
    seed ? { maghribAt: seed.maghribAt, fajrAt: seed.fajrAt } : null,
  );
  const [editField, setEditField] = useState<EditField | null>(null);

  const autoDetect = useCallback(() => {
    const detected = detectTimes(location);
    setMaghrib(detected?.maghrib ?? null);
    setFajr(detected?.fajr ?? null);
    setPrayerBounds(detected ? { maghribAt: detected.maghribAt, fajrAt: detected.fajrAt } : null);
  }, [location]);

  const setEditingValue = useCallback(
    (next: WallClockValue) => {
      setPrayerBounds(null);
      if (editField === "fajr") setFajr(next);
      else setMaghrib(next);
    },
    [editField],
  );

  const result = useMemo(() => {
    const bounds =
      prayerBounds ??
      (maghrib && fajr
        ? resolveNightBoundsForNow(maghrib, fajr, now, location.timeZone)
        : undefined);
    if (!bounds) return undefined;
    return {
      ...computeNightDividers(bounds.maghribAt, bounds.fajrAt),
      maghribAt: bounds.maghribAt,
      fajrAt: bounds.fajrAt,
    };
  }, [fajr, location.timeZone, maghrib, now, prayerBounds]);

  const countdownLabel = useMemo(() => {
    if (!result) return undefined;
    const nowMs = now.getTime();
    if (nowMs < result.lastThird.getTime()) {
      const minutes = Math.max(0, Math.round((result.lastThird.getTime() - nowMs) / 60_000));
      return t("lastThirdNight.willStartIn", { time: formatDuration(minutes, t) });
    }
    if (nowMs < result.fajrAt.getTime()) {
      const minutes = Math.max(0, Math.round((result.fajrAt.getTime() - nowMs) / 60_000));
      return t("lastThirdNight.timeRemaining", { time: formatDuration(minutes, t) });
    }
    return undefined;
  }, [now, result, t]);

  const formatWall = (value: WallClockValue | null) =>
    value ? formatDisplayHhMm(value.hour, value.minute, timeFormat) : PRAYER_TIME_UNAVAILABLE;

  const editingValue = editField === "fajr" ? fajr : maghrib;

  const heroCard = (
    <Card
      padding="four"
      style={{
        backgroundColor: tokens.status.info.soft,
        borderColor: withAlpha(tokens.status.info.color, tokens.isDark ? 0.45 : 0.28),
        borderWidth: BorderWidth.hairline,
      }}
    >
      {result ? (
        <View style={styles.hero}>
          <ThemedText type="caption" style={{ color: tokens.status.info.text }}>
            {t("lastThirdNight.lastThirdLabel")}
          </ThemedText>
          <ThemedText type="display" style={[styles.heroTime, { color: tokens.status.info.text }]}>
            {formatPrayerTime(result.lastThird, timeFormat, location.timeZone)}
          </ThemedText>
          {countdownLabel ? (
            <ThemedText type="small" style={[styles.countdown, { color: tokens.status.info.text }]}>
              {countdownLabel}
            </ThemedText>
          ) : null}
          <View style={styles.heroMeta}>
            <View style={styles.metaItem}>
              <ThemedText type="caption" themeColor="mutedForeground">
                {t("lastThirdNight.midNightLabel")}
              </ThemedText>
              <ThemedText type="smallBold">
                {formatPrayerTime(result.midNight, timeFormat, location.timeZone)}
              </ThemedText>
            </View>
            <View style={[styles.metaDivider, { backgroundColor: colors.border }]} />
            <View style={styles.metaItem}>
              <ThemedText type="caption" themeColor="mutedForeground">
                {t("lastThirdNight.nightLengthLabel")}
              </ThemedText>
              <ThemedText type="smallBold">
                {formatDuration(result.nightDurationMinutes, t)}
              </ThemedText>
            </View>
          </View>
        </View>
      ) : (
        <ThemedText type="small" themeColor="mutedForeground" style={styles.centered}>
          {t("lastThirdNight.invalidTimes")}
        </ThemedText>
      )}
    </Card>
  );

  const timesCard = (
    <Card>
      <View style={styles.timesHeader}>
        <ThemedText type="smallBold">{t("lastThirdNight.basedOn")}</ThemedText>
        <PressableScale
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel={t("lastThirdNight.autoDetect")}
          onPress={autoDetect}
          style={[styles.refreshRow, isTV() && styles.refreshRowTv]}
        >
          <SymbolView
            name={{ ios: "location.fill", android: "my_location", web: "my_location" }}
            size={14}
            tintColor={colors.accent}
          />
          <ThemedText type="caption" style={{ color: colors.accentText }}>
            {t("lastThirdNight.autoDetect")}
          </ThemedText>
        </PressableScale>
      </View>

      <View style={styles.timeRow}>
        <TimeChip
          label={t("lastThirdNight.maghribLabel")}
          value={formatWall(maghrib)}
          onPress={() => setEditField("maghrib")}
          editLabel={t("lastThirdNight.editTime", { prayer: t("prayers.maghrib") })}
          preferredFocus
        />
        <SymbolView name={forwardIcon} size={16} tintColor={colors.mutedForeground} />
        <TimeChip
          label={t("lastThirdNight.fajrLabel")}
          value={formatWall(fajr)}
          onPress={() => setEditField("fajr")}
          editLabel={t("lastThirdNight.editTime", { prayer: t("prayers.fajr") })}
        />
      </View>

      <ThemedText type="caption" themeColor="mutedForeground" style={styles.locationHint}>
        {tTv(t, "lastThirdNight.autoDetectHint", "lastThirdNight.autoDetectHintTv", {
          location: location.label,
        })}
      </ThemedText>
    </Card>
  );

  const hadithCard = (
    <Card>
      <View style={styles.hadithHeader}>
        <SymbolView
          name={{ ios: "quote.opening", android: "format_quote", web: "format_quote" }}
          size={16}
          tintColor={colors.mutedForeground}
        />
        <ThemedText type="smallBold">{t("lastThirdNight.hadithTitle")}</ThemedText>
      </View>
      <HadithExcerptCard hadithId={LAST_THIRD_HADITH_ID} />
    </Card>
  );

  return (
    <ScreenLayout
      maxContentWidth={twoPane ? 1320 : undefined}
      eyebrow={t("lastThirdNight.eyebrow")}
      title={t("lastThirdNight.title")}
      subtitle={t("lastThirdNight.subtitle")}
      onBack={() => goBackOrReplace(router, "/tahajjud")}
    >
      <ToolSeo path="/last-third-night" name={t("lastThirdNight.title")} />
      <Stagger>
        {twoPane ? (
          <View style={styles.split}>
            <View style={styles.primary}>
              {heroCard}
              {result ? (
                <Card>
                  <NightTimeline
                    maghribAt={result.maghribAt}
                    midNight={result.midNight}
                    lastThird={result.lastThird}
                    fajrAt={result.fajrAt}
                    now={now}
                    format={(date) => formatPrayerTime(date, timeFormat, location.timeZone)}
                  />
                </Card>
              ) : null}
              {hadithCard}
            </View>
            <View style={styles.aside}>{timesCard}</View>
          </View>
        ) : null}
        {twoPane ? null : heroCard}
        {twoPane ? null : timesCard}
        {twoPane ? null : hadithCard}
      </Stagger>

      <Sheet
        accessibilityLabel={
          editField === "fajr" ? t("lastThirdNight.fajrLabel") : t("lastThirdNight.maghribLabel")
        }
        visible={editField != null}
        onClose={() => setEditField(null)}
        variant="bottom"
        solid
      >
        <View style={styles.sheetBody}>
          <ThemedText type="subtitle">
            {editField === "fajr"
              ? t("lastThirdNight.fajrLabel")
              : t("lastThirdNight.maghribLabel")}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("lastThirdNight.editHint")}
          </ThemedText>
          {editField ? (
            <WallClockPicker
              // Nothing detected to start from (polar day / night): the picker
              // opens at midnight; nothing is stored until the user picks a time.
              value={editingValue ?? PICKER_START}
              onChange={setEditingValue}
            />
          ) : null}
          <Button
            label={t("common.done")}
            fullWidth
            onPress={() => setEditField(null)}
            style={styles.sheetDone}
          />
        </View>
      </Sheet>
    </ScreenLayout>
  );
}

/**
 * Desktop: the night as a proportional bar — Maghrib → midnight (½) → last
 * third (⅔) → Fajr — with the last third highlighted and a live "now" marker.
 */
function TimeChip({
  label,
  value,
  onPress,
  editLabel,
  preferredFocus,
}: {
  label: string;
  value: string;
  onPress: () => void;
  editLabel: string;
  /** TV: initial D-pad focus (the times are the screen's primary control). */
  preferredFocus?: boolean;
}) {
  const { colors, tokens } = useThemeTokens();
  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={editLabel}
      {...(preferredFocus && isTV() ? { hasTVPreferredFocus: true } : {})}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: colors.muted }]}
    >
      <View style={styles.chipHeader}>
        <ThemedText type="caption" themeColor="mutedForeground">
          {label}
        </ThemedText>
        <IconWell
          icon={{ ios: "pencil", android: "edit", web: "edit" }}
          size={13}
          well={28}
          radius={Radius.pill}
          tint={colors.accent}
          background={withAlpha(colors.accent, tokens.isDark ? 0.22 : 0.14)}
        />
      </View>
      <ThemedText
        type="title"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.55}
        style={{ color: tokens.accentOnSoft }}
      >
        {value}
      </ThemedText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  split: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.four,
  },
  primary: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.three,
  },
  aside: {
    width: 380,
    maxWidth: "40%",
  },
  hero: {
    alignItems: "center",
    gap: Spacing.one,
  },
  heroTime: {
    fontSize: 48,
    lineHeight: 56,
    letterSpacing: -1,
  },
  countdown: {
    opacity: 0.85,
    textAlign: "center",
  },
  heroMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    marginTop: Spacing.three,
    width: "100%",
    justifyContent: "center",
  },
  metaItem: {
    alignItems: "center",
    gap: Spacing.half,
    flex: 1,
  },
  metaDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
  },
  centered: {
    textAlign: "center",
  },
  timesHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
    marginBottom: Spacing.three,
  },
  refreshRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
    minHeight: Control.minTouch,
  },
  refreshRowTv: {
    minHeight: TvLayout.chipMinHeight,
  },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  chip: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.two,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
  chipHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  locationHint: {
    marginTop: Spacing.three,
    textAlign: "center",
  },
  hadithHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    marginBottom: Spacing.two,
  },
  sheetBody: {
    gap: Spacing.three,
    alignItems: "center",
  },
  sheetDone: {
    marginTop: Spacing.two,
    alignSelf: "stretch",
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/last-third-night");
