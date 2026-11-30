import type { AppLocale } from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";
import { useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { FastStatusSheet } from "@/components/fast-status-sheet";
import { HijriAdjustLink } from "@/components/hijri/hijri-adjust-link";
import { PolarTimesNote } from "@/components/polar/polar-times-note";
import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { RamadanFiqhCard } from "@/components/ramadan/ramadan-fiqh-card";
import { RamadanMakeUpOffer } from "@/components/ramadan/ramadan-make-up-offer";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContentState } from "@/components/ui/content-state";
import { FocusHighlight } from "@/components/ui/focus-highlight";
import { IconButton } from "@/components/ui/icon-button";
import { IconWell } from "@/components/ui/icon-well";
import { PressableScale } from "@/components/ui/pressable-scale";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvUndoButton } from "@/components/ui/tv-undo-button";
import { BorderWidth, Radius, Spacing, withAlpha } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useHijriRead } from "@/hooks/use-hijri-adjustment";
import { useMadhhabPrompt } from "@/hooks/use-madhhab-prompt";
import { useNow } from "@/hooks/use-now";
import { useScreenFocus } from "@/hooks/use-screen-focus";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useUndoToast } from "@/hooks/use-undo-toast";
import { formatCompactGridDateFromIso } from "@/lib/calendar-format";
import { triggerHaptic } from "@/lib/haptics";
import { hijriToGregorian } from "@/lib/hijri";
import { tTv } from "@/lib/i18n/t-tv";
import { localeToBcp47 } from "@/lib/locale-bcp47";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { formatDuration, formatMarkedPrayerTime } from "@/lib/prayer-times";
import { TASBEEH_ICON } from "@/lib/quick-actions";
import { getRamadanInfo, RAMADAN_MONTH } from "@/lib/ramadan";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { SURAH_AL_QADR_PASSAGE } from "@/lib/tasbeeh-voice/recite-instead";
import { LAYLAT_AL_QADR_DUA_ID } from "@/lib/tasbeeh-voice/voice-zikr";
import {
  type FastStatus,
  fastingStore,
  useEnsureFastingLoaded,
  useFastingActions,
  useFastingDays,
  useFastingLoadError,
  useFastingReady,
  useFastStatus,
} from "@/stores/fasting-store";
import { useLocation } from "@/stores/location-store";
import { usePreferences } from "@/stores/preferences-store";

/** Six columns × five rows keeps all 29–30 days evenly spaced on any screen width. */
const GRID_COLUMNS = 6;
/** TV: 10 × 3 grid fits the whole month in the landscape pane (fewer D-pad rows). */
const TV_GRID_COLUMNS = 10;
/** Wide web / tablets: three rows of ten beside the times aside. */
const WIDE_GRID_COLUMNS = 10;
/** Window width at/above which the fasting log sits beside a times/summary aside. */
const WIDE_BREAKPOINT = 1024;

function formatCount(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** Compact Gregorian span for the fasting-log banner, e.g. "Feb 18 – Mar 19, 2026". */
function formatGregorianRange(startIso: string, endIso: string, locale: AppLocale): string {
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
  const bcp = localeToBcp47(locale);
  const formatter = new Intl.DateTimeFormat(bcp, opts);
  if (typeof formatter.formatRange === "function") {
    return formatter.formatRange(start, end);
  }
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}

export default function RamadanScreen() {
  // §4.1.1 item 4: once per session while the madhhab was never chosen.
  const madhhabPrompt = useMadhhabPrompt();
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { scrollRef, register, onScroll, isFocused } = useScreenFocus();
  const location = useLocation();
  const prefs = usePreferences();
  // Minute-aligned so "Iftar in N min" flips on the minute; on web the first
  // paint uses the SSG anchor so the static export hydrates without a mismatch.
  const now = useNow(60_000);
  useEnsureFastingLoaded();
  const days = useFastingDays();
  const fastingReady = useFastingReady();
  const fastingLoadError = useFastingLoadError();
  const { setStatus } = useFastingActions();
  const undoToast = useUndoToast();
  const today = getLocalDateString(now);
  const todayStatus = useFastStatus(today);

  /** Logs (or clears) one day and offers Undo; the feedback is a toast + haptic, never silent. */
  const logDay = (date: string, status: FastStatus | null) => {
    const before = days[date] ?? null;
    if (before === status) return;
    triggerHaptic(status === "fasted" ? "success" : "selection");
    void undoToast.run({
      do: () => setStatus(date, status),
      undo: () => setStatus(date, before),
      messageKey: status === null ? "ramadan.toastCleared" : `ramadan.toast.${status}`,
      type: status === null ? "info" : "success",
    });
  };
  const [sheetDay, setSheetDay] = useState<{ day: number; date: string } | null>(null);
  const tv = isTV();
  const { width } = useWindowDimensions();
  const wide = !tv && width >= WIDE_BREAKPOINT;

  // D14: a Hijri correction moves Ramadan's days — the reader re-keys when it changes.
  const readHijri = useHijriRead();
  const info = useMemo(
    () => readHijri(() => getRamadanInfo(location, now)),
    [readHijri, location, now],
  );
  const locale = prefs.locale as AppLocale;
  const success = tokens.status.success;
  const danger = tokens.status.danger;
  const infoTone = tokens.status.info;

  const ramadanDays = useMemo(
    () =>
      readHijri(() =>
        Array.from({ length: info.fastingLogTotalDays }, (_, i) => {
          const day = i + 1;
          return {
            day,
            date: getLocalDateString(
              hijriToGregorian(info.fastingLogHijriYear, RAMADAN_MONTH, day),
            ),
          };
        }),
      ),
    [readHijri, info.fastingLogTotalDays, info.fastingLogHijriYear],
  );

  const ramadanDayDates = useMemo(() => ramadanDays.map((d) => d.date), [ramadanDays]);

  const fastingLogGregorianRange = useMemo(() => {
    const first = ramadanDays[0]?.date;
    const last = ramadanDays[ramadanDays.length - 1]?.date;
    if (!first || !last) return "";
    return formatGregorianRange(first, last, locale);
  }, [ramadanDays, locale]);

  type RamadanDayCell = (typeof ramadanDays)[number];
  type GridCell = RamadanDayCell | { type: "pad"; key: string };

  const gridColumns = tv ? TV_GRID_COLUMNS : wide ? WIDE_GRID_COLUMNS : GRID_COLUMNS;
  const gridRows = useMemo(() => {
    const rows: GridCell[][] = [];
    for (let i = 0; i < ramadanDays.length; i += gridColumns) {
      const slice = ramadanDays.slice(i, i + gridColumns);
      const row: GridCell[] = [...slice];
      for (let pad = slice.length; pad < gridColumns; pad += 1) {
        row.push({ type: "pad", key: `pad-${i + pad}` });
      }
      rows.push(row);
    }
    return rows;
  }, [ramadanDays, gridColumns]);

  const fastedCount = ramadanDays.filter((d) => days[d.date] === "fasted").length;
  const missedCount = ramadanDays.filter((d) => days[d.date] === "missed").length;
  const exemptCount = ramadanDays.filter((d) => days[d.date] === "exempt").length;
  const progress = info.fastingLogTotalDays > 0 ? fastedCount / info.fastingLogTotalDays : 0;
  const progressPct = Math.round(progress * 100);
  const hasFutureLogDays = ramadanDays.some((d) => d.date > today);
  const showBackfillNote = !info.isRamadan;
  const showFutureDaysNote = info.isRamadan && hasFutureLogDays;
  const showLastTenCard = info.isRamadan && (info.day >= 21 || isFocused("ramadan-lastTen"));
  const showLaylatCard = info.isRamadan && (info.day >= 21 || isFocused("ramadan-laylatQadr"));

  const countdown = useMemo(() => {
    // No Fajr or Maghrib here today (polar day / night): no countdown at all,
    // rather than a false "fast complete" (the time boxes show "—").
    if (!info.suhoorEnds || !info.iftar) return null;
    const suhoorMs = info.suhoorEnds.getTime();
    const iftarMs = info.iftar.getTime();
    const nowMs = now.getTime();

    if (nowMs < suhoorMs) {
      const minutes = Math.max(0, Math.round((suhoorMs - nowMs) / 60000));
      return {
        label: t("ramadan.countdownSuhoor", { time: formatDuration(minutes, t) }),
        tone: "suhoor" as const,
      };
    }
    if (nowMs < iftarMs) {
      const minutes = Math.max(0, Math.round((iftarMs - nowMs) / 60000));
      return {
        label: t("ramadan.countdownIftar", { time: formatDuration(minutes, t) }),
        tone: "iftar" as const,
      };
    }
    return { label: t("ramadan.afterIftar"), tone: "done" as const };
  }, [info.iftar, info.suhoorEnds, now, t]);

  const statusColor = (status: FastStatus | undefined) => {
    if (status === "fasted") return success;
    if (status === "missed") return danger;
    if (status === "exempt") return infoTone;
    return null;
  };

  const statusLabel = (status: FastStatus | undefined) => {
    if (status === "fasted") return t("ramadan.statusFasted");
    if (status === "missed") return t("ramadan.statusMissed");
    if (status === "exempt") return t("ramadan.statusExempt");
    return t("ramadan.statusNone");
  };

  const todayCard = info.isRamadan ? (
    <Card
      style={[
        styles.todayCard,
        {
          backgroundColor: tokens.accentSoft,
          borderColor: colors.accent,
          borderWidth: BorderWidth.thin,
        },
      ]}
    >
      <View style={styles.todayRow}>
        <IconWell
          icon={{ ios: "moon.stars.fill", android: "nightlight", web: "nightlight" }}
          tint={colors.accent}
          background={withAlpha(colors.accent, 0.12)}
          well={44}
          size={20}
        />
        <View style={styles.todayCopy}>
          <ThemedText type="smallBold">{t("ramadan.todayTitle")}</ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("ramadan.dayOf", { day: info.day, total: info.totalDays })}
          </ThemedText>
        </View>
        <IconButton
          name={
            todayStatus === "fasted"
              ? { ios: "checkmark.circle.fill", android: "check_circle", web: "check_circle" }
              : {
                  ios: "circle",
                  android: "radio_button_unchecked",
                  web: "radio_button_unchecked",
                }
          }
          size={28}
          tintColor={todayStatus === "fasted" ? success.color : colors.mutedForeground}
          accessibilityLabel={t("ramadan.fastedToday")}
          accessibilityState={{ selected: todayStatus === "fasted" }}
          haptic={false}
          onPress={() => logDay(today, todayStatus === "fasted" ? null : "fasted")}
        />
      </View>
    </Card>
  ) : null;

  const timesCard = (
    <FocusHighlight ref={register("ramadan-times")} active={isFocused("ramadan-times")}>
      <Card>
        <SectionHeader
          title={t("ramadan.timesTitle")}
          icon={{ ios: "moon.stars.fill", android: "nightlight", web: "nightlight" }}
        />
        {countdown ? (
          <View
            style={[
              styles.countdownBanner,
              {
                backgroundColor:
                  countdown.tone === "iftar"
                    ? tokens.status.warning.soft
                    : countdown.tone === "suhoor"
                      ? tokens.accentSoft
                      : success.soft,
              },
            ]}
          >
            <ThemedText
              type="smallBold"
              style={{
                color:
                  countdown.tone === "iftar"
                    ? tokens.status.warning.color
                    : countdown.tone === "suhoor"
                      ? colors.accent
                      : success.color,
              }}
            >
              {countdown.label}
            </ThemedText>
          </View>
        ) : null}
        <View style={styles.times}>
          <View
            style={[
              styles.timeBox,
              {
                backgroundColor: tokens.accentSoft,
                borderColor: withAlpha(colors.accent, 0.2),
              },
            ]}
          >
            <IconWell
              icon={{ ios: "sunrise.fill", android: "wb_twilight", web: "wb_twilight" }}
              tint={colors.accent}
              background={withAlpha(colors.accent, 0.14)}
              well={36}
              size={16}
            />
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("ramadan.suhoor")}
            </ThemedText>
            <ThemedText type="header" style={{ color: tokens.accentOnSoft }}>
              {formatMarkedPrayerTime(
                info.suhoorEnds,
                prefs.timeFormat,
                location.timeZone,
                info.suhoorEstimated,
              )}
            </ThemedText>
          </View>
          <View
            style={[
              styles.timeBox,
              {
                backgroundColor: tokens.status.warning.soft,
                borderColor: tokens.status.warning.border,
              },
            ]}
          >
            <IconWell
              icon={{ ios: "sunset.fill", android: "wb_sunny", web: "wb_sunny" }}
              tint={tokens.status.warning.color}
              background={withAlpha(tokens.status.warning.color, 0.14)}
              well={36}
              size={16}
            />
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("ramadan.iftar")}
            </ThemedText>
            <ThemedText type="header" style={{ color: tokens.status.warning.onSoft }}>
              {formatMarkedPrayerTime(
                info.iftar,
                prefs.timeFormat,
                location.timeZone,
                info.iftarEstimated,
              )}
            </ThemedText>
          </View>
        </View>
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.hint}>
          {t("ramadan.timesHint")}
        </ThemedText>
        <PolarTimesNote />
      </Card>
    </FocusHighlight>
  );

  const lastTenCard = showLastTenCard ? (
    <FocusHighlight ref={register("ramadan-lastTen")} active={isFocused("ramadan-lastTen")}>
      <Card>
        <SectionHeader
          title={t("ramadan.lastTenTitle")}
          icon={{ ios: "sparkles", android: "auto_awesome", web: "auto_awesome" }}
        />
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.seasonBody}>
          {t("ramadan.lastTenBody")}
        </ThemedText>
      </Card>
    </FocusHighlight>
  ) : null;

  const laylatCard = showLaylatCard ? (
    <FocusHighlight ref={register("ramadan-laylatQadr")} active={isFocused("ramadan-laylatQadr")}>
      <Card>
        <SectionHeader
          title={t("ramadan.laylatQadrTitle")}
          icon={{ ios: "book.fill", android: "menu_book", web: "menu_book" }}
        />
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.seasonBody}>
          {t("ramadan.laylatQadrBody")}
        </ThemedText>
        {/* Phones / web: count the dua the Prophet ﷺ taught Aisha (Tirmidhi 3513)
            and recite Surah al-Qadr along (D68 / D69). */}
        {tv ? null : (
          <View style={styles.laylatActions}>
            <Button
              label={t("handsFreeZikr2.ramadan.countDua")}
              icon={TASBEEH_ICON}
              variant="secondary"
              size="sm"
              onPress={() =>
                router.push({
                  pathname: "/tasbeeh/dua/[id]",
                  params: { id: LAYLAT_AL_QADR_DUA_ID },
                })
              }
            />
            <ReciteAlongButton
              passage={SURAH_AL_QADR_PASSAGE}
              label={t("handsFreeZikr2.ramadan.reciteQadr")}
              size="sm"
            />
          </View>
        )}
      </Card>
    </FocusHighlight>
  ) : null;

  const fastingCard = (
    <Card>
      <SectionHeader
        title={t("ramadan.fastingTitle")}
        icon={{ ios: "checkmark.seal.fill", android: "verified", web: "verified" }}
      />
      <HijriAdjustLink year={info.fastingLogHijriYear} month={RAMADAN_MONTH} />

      {showBackfillNote ? (
        <View
          style={[
            styles.logNote,
            { backgroundColor: tokens.accentSoft, borderColor: withAlpha(colors.accent, 0.2) },
          ]}
        >
          <ThemedText type="caption" style={{ color: tokens.accentOnSoft }}>
            {tTv(t, "ramadan.fastingLogBackfillNote", "ramadan.fastingLogBackfillNoteTv", {
              year: info.fastingLogHijriYear,
              gregorian: fastingLogGregorianRange,
            })}
          </ThemedText>
        </View>
      ) : null}

      {showFutureDaysNote ? (
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.logNoteInline}>
          {t("ramadan.gridFutureDaysNote")}
        </ThemedText>
      ) : null}

      <View style={styles.statsRow}>
        <View
          style={[styles.statBox, { backgroundColor: success.soft, borderColor: success.border }]}
        >
          <ThemedText type="header" style={[styles.statValue, { color: success.text }]}>
            {formatCount(fastedCount, locale)}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("ramadan.statusFasted")}
          </ThemedText>
        </View>
        <View
          style={[styles.statBox, { backgroundColor: danger.soft, borderColor: danger.border }]}
        >
          <ThemedText type="header" style={[styles.statValue, { color: danger.text }]}>
            {formatCount(missedCount, locale)}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("ramadan.statusMissed")}
          </ThemedText>
        </View>
        <View
          style={[styles.statBox, { backgroundColor: infoTone.soft, borderColor: infoTone.border }]}
        >
          <ThemedText type="header" style={[styles.statValue, { color: infoTone.text }]}>
            {formatCount(exemptCount, locale)}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("ramadan.statusExempt")}
          </ThemedText>
        </View>
      </View>

      <View style={styles.progressBlock}>
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("ramadan.fastedCount", { count: fastedCount, total: info.fastingLogTotalDays })}
          {progressPct > 0 ? ` · ${progressPct}%` : ""}
        </ThemedText>
        <ProgressBar
          value={progress}
          accessibilityLabel={t("a11yProgress.ramadanFasts")}
          height={6}
          color={success.color}
        />
      </View>

      <View style={styles.grid}>
        {gridRows.map((row) => (
          <View key={row.find((cell) => "day" in cell)?.day} style={styles.gridRow}>
            {row.map((cell) => {
              if (!("day" in cell)) {
                return <View key={cell.key} style={styles.gridCell} />;
              }

              const { day, date } = cell;
              const status = days[date];
              const palette = statusColor(status);
              const isToday = date === today;
              const isFuture = date > today;
              const gregorianLabel = formatCompactGridDateFromIso(date, "gregorian", locale);

              return (
                <View key={day} style={styles.gridCell}>
                  <PressableScale
                    haptic="selection"
                    disabled={isFuture}
                    accessibilityRole="button"
                    accessibilityLabel={t("ramadan.dayCellStatus", {
                      day,
                      gregorian: gregorianLabel,
                      status: statusLabel(status),
                    })}
                    accessibilityHint={
                      isFuture ? undefined : tTv(t, "ramadan.dayCellHint", "ramadan.dayCellHintTv")
                    }
                    accessibilityState={{ disabled: isFuture }}
                    onPress={() => setSheetDay({ day, date })}
                    // borderRadius must live on PressableScale so Android's
                    // Material ripple clips to the circle (not a square).
                    style={[
                      styles.dayCircle,
                      tv ? styles.dayCircleTv : null,
                      {
                        backgroundColor: palette ? palette.soft : colors.muted,
                        // TV: mark "today" in foreground, not accent — the accent
                        // ring is reserved for D-pad focus.
                        borderColor: isToday
                          ? tv
                            ? colors.foreground
                            : colors.accent
                          : (palette?.border ?? "transparent"),
                        borderWidth: isToday ? 2 : palette ? 1 : 0,
                        opacity: isFuture ? 0.35 : 1,
                      },
                    ]}
                  >
                    <View style={styles.cellContent}>
                      <ThemedText
                        type="smallBold"
                        style={{ color: palette ? palette.text : colors.mutedForeground }}
                      >
                        {formatCount(day, locale)}
                      </ThemedText>
                      {palette && status ? (
                        <SymbolView
                          name={STATUS_GLYPH[status]}
                          size={10}
                          tintColor={palette.color}
                        />
                      ) : null}
                    </View>
                  </PressableScale>
                </View>
              );
            })}
          </View>
        ))}
      </View>

      <View style={styles.legend}>
        <LegendSwatch
          color={success.color}
          glyph={STATUS_GLYPH.fasted}
          label={t("ramadan.statusFasted")}
        />
        <LegendSwatch
          color={danger.color}
          glyph={STATUS_GLYPH.missed}
          label={t("ramadan.statusMissed")}
        />
        <LegendSwatch
          color={infoTone.color}
          glyph={STATUS_GLYPH.exempt}
          label={t("ramadan.statusExempt")}
        />
      </View>
      <ThemedText type="caption" themeColor="mutedForeground" style={styles.legendHint}>
        {tTv(t, "ramadan.gridHint", "ramadan.gridHintTv")}
      </ThemedText>
    </Card>
  );

  // NF-3.0a: offer (never auto-apply) adding this Ramadan's make-up days to fasting qaza.
  const makeUpOffer = (
    <RamadanMakeUpOffer
      hijriYear={info.fastingLogHijriYear}
      ramadanDates={ramadanDayDates}
      fastStatus={days}
      today={today}
    />
  );
  const fiqhCard = <RamadanFiqhCard />;

  const disclaimer = (
    <View style={styles.disclaimerRow}>
      <SymbolView
        name={{ ios: "info.circle", android: "info", web: "info" }}
        size={14}
        tintColor={colors.mutedForeground}
      />
      <ThemedText type="caption" themeColor="mutedForeground" style={styles.disclaimer}>
        {t("ramadan.disclaimer")}
      </ThemedText>
    </View>
  );

  // Before the log hydrates, a skeleton stands in for the grid (never an all-empty month).
  const fastingBody = (
    <ContentState
      status={fastingReady ? "ready" : fastingLoadError ? "error" : "loading"}
      onRetry={() => void fastingStore.getState().load()}
      skeleton="card"
      skeletonCount={1}
      loadingLabel={t("uiFeedback.loading")}
    >
      {fastingCard}
    </ContentState>
  );

  return (
    <ScreenLayout
      eyebrow={t("ramadan.eyebrow")}
      title={t("ramadan.title")}
      subtitle={
        info.isRamadan
          ? t("ramadan.dayOf", { day: info.day, total: info.totalDays })
          : t("ramadan.subtitle")
      }
      onBack={() => goBackOrReplace(router, "/")}
      scrollRef={scrollRef}
      onScroll={onScroll}
    >
      {/* TV: toasts take no focus — the Undo lives on the page (B-04). */}
      <TvUndoButton controller={undoToast} />
      <Seo path="/ramadan" />
      {madhhabPrompt.sheet}
      {wide ? (
        // Wide web / tablets: the 30-day log gets the main column (3 rows of 10);
        // today, Suhoor / Iftar and seasonal notes sit in an aside beside it.
        <View style={styles.wideRoot}>
          <View style={styles.wideMain}>
            <Stagger>
              {fastingBody}
              {makeUpOffer}
              {disclaimer}
            </Stagger>
          </View>
          <View style={[styles.wideAside, { width: width >= 1440 ? 400 : 360 }]}>
            <Stagger entranceKey="ramadan-aside">
              {todayCard}
              {timesCard}
              {lastTenCard}
              {laylatCard}
              {fiqhCard}
            </Stagger>
          </View>
        </View>
      ) : (
        <Stagger>
          {todayCard}
          {timesCard}
          {lastTenCard}
          {laylatCard}
          {fastingBody}
          {makeUpOffer}
          {fiqhCard}
          {disclaimer}
        </Stagger>
      )}

      <FastStatusSheet
        visible={sheetDay != null}
        dayLabel={
          sheetDay
            ? t("ramadan.dayCell", {
                day: sheetDay.day,
                gregorian: formatCompactGridDateFromIso(sheetDay.date, "gregorian", locale),
              })
            : ""
        }
        currentStatus={sheetDay ? days[sheetDay.date] : undefined}
        onSelect={(status) => {
          if (sheetDay) logDay(sheetDay.date, status);
        }}
        onClose={() => setSheetDay(null)}
      />
    </ScreenLayout>
  );
}

/** State glyphs for the 30-day grid — fasted / missed / exempt read without colour. */
const STATUS_GLYPH: Record<FastStatus, SymbolViewProps["name"]> = {
  fasted: { ios: "checkmark", android: "check", web: "check" },
  missed: { ios: "xmark", android: "close", web: "close" },
  exempt: { ios: "minus", android: "remove", web: "remove" },
};

function LegendSwatch({
  color,
  glyph,
  label,
}: {
  color: string;
  glyph: SymbolViewProps["name"];
  label: string;
}) {
  return (
    <View style={styles.legendItem}>
      <SymbolView name={glyph} size={12} tintColor={color} />
      <ThemedText type="caption" themeColor="mutedForeground">
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  todayCard: { gap: Spacing.two },
  wideRoot: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.four },
  wideMain: { flex: 1, minWidth: 0 },
  wideAside: { flexShrink: 0 },
  todayRow: { flexDirection: "row", alignItems: "center", gap: Spacing.three },
  todayCopy: { flex: 1, gap: Spacing.half },
  countdownBanner: {
    marginTop: Spacing.three,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    alignItems: "center",
  },
  times: { flexDirection: "row", gap: Spacing.two, marginTop: Spacing.three },
  timeBox: {
    flex: 1,
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
    alignItems: "flex-start",
  },
  hint: { marginTop: Spacing.three },
  seasonBody: { marginTop: Spacing.two, lineHeight: 20 },
  laylatActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  logNote: {
    marginTop: Spacing.three,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
  },
  logNoteInline: { marginTop: Spacing.three },
  statsRow: { flexDirection: "row", gap: Spacing.two, marginTop: Spacing.three },
  statBox: {
    flex: 1,
    alignItems: "center",
    gap: Spacing.one,
    paddingVertical: Spacing.twoHalf,
    paddingHorizontal: Spacing.one,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
  },
  statValue: { lineHeight: 28 },
  progressBlock: { gap: Spacing.two, marginTop: Spacing.three, marginBottom: Spacing.three },
  grid: { gap: Spacing.one },
  gridRow: { flexDirection: "row" },
  gridCell: { flex: 1, alignItems: "center" },
  dayCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  dayCircleTv: {
    width: TvLayout.minFocusTarget,
    height: TvLayout.minFocusTarget,
    borderRadius: TvLayout.minFocusTarget / 2,
  },
  legend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.three,
    justifyContent: "center",
    marginTop: Spacing.three,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: Spacing.oneHalf },
  cellContent: { alignItems: "center", justifyContent: "center", gap: 1 },
  legendHint: { marginTop: Spacing.two, textAlign: "center" },
  disclaimerRow: { flexDirection: "row", gap: Spacing.two, alignItems: "flex-start" },
  disclaimer: { flex: 1 },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/ramadan");
