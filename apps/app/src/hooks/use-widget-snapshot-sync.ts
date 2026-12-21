import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { usePinLock } from "@/features/pin-lock/providers/pin-lock-provider";
import { useAdhkarClock } from "@/hooks/use-adhkar-clock";
import { useAdhkarDayCounts } from "@/hooks/use-adhkar-day-counts";
import { useToday } from "@/hooks/use-today";
import { runLatestSnapshotSync } from "@/lib/appSurfaces/snapshot-sync-queue";
import { refreshRegisteredAndroidWidgets } from "@/lib/appSurfaces/widgets/androidTaskHandler";
import { afterSalahTasbeehSteps } from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import { widgetRefreshBoundaries } from "@/lib/appSurfaces/widgets/resolveSnapshotAt";
import {
  buildWidgetSnapshot,
  writeWidgetSnapshot,
} from "@/lib/appSurfaces/widgets/snapshotStorage";
import { ensureDailyHadithPool } from "@/lib/daily-hadith";
import {
  nativePublishAndroidWidgetPreviews,
  nativePushWearSnapshot,
  nativeScheduleWidgetRefresh,
} from "@/lib/external-commands/native-bridge";
import { hijriAdjustmentSignature } from "@/lib/hijri-adjustment";
import { syncLiveActivity } from "@/lib/live-activity";
import {
  LIVE_ACTIVITY_AFTER_SALAH_WINDOW_MS,
  LIVE_ACTIVITY_MARK_WINDOW_MS,
} from "@/lib/live-activity/state";
import { toAppLocale } from "@/lib/locale-bcp47";
import { syncOngoingNotification } from "@/lib/ongoing-notification";
import { isTV } from "@/lib/platform/is-tv";
import { runWhenIdle } from "@/lib/run-when-idle";
import { captureAppException } from "@/lib/sentry";
import { syncTvHomeSurfaces } from "@/lib/tv-home/sync";
import { ensureZikrCorpus, getZikrById } from "@/lib/zikr";
import { useTheme } from "@/providers/theme-provider";
import {
  useEnsureCustomTasbeehLoaded,
  useTasbeehUpdatedToday,
} from "@/stores/custom-tasbeeh-store";
import {
  useEnsureFridayChecklistLoaded,
  useFridayChecklistForDate,
} from "@/stores/friday-checklist-store";
import { useEnsureKhatmLoaded, useKhatm } from "@/stores/khatm-store";
import { useLocation, useLocationStatus } from "@/stores/location-store";
import { usePreferences } from "@/stores/preferences-store";
import { useDailySummary, useTodayPrayers } from "@/stores/tracker-store";
import { ensureZikrListsLoaded, useZikrListsVersion } from "@/stores/zikr-lists-store";

/** Longer than a typical theme toggle paint so native I/O never contends with UI. */
const WIDGET_SYNC_DEBOUNCE_MS = 750;

/**
 * Syncs are fire-and-forget (debounce / boundary timers); a failing native write
 * or content chunk is reported instead of surfacing as an unhandled rejection.
 * The next trigger retries.
 */
function reportSyncFailure(error: unknown): void {
  captureAppException(error, { tags: { area: "widgets", phase: "snapshot-sync" } });
}

/** Refresh home-screen widget snapshot when prayer data, locale, or theme changes. */
export function useWidgetSnapshotSync(enabled = true): void {
  const { t, i18n } = useTranslation();
  const { scheme, colors, colorMode } = useTheme();
  const location = useLocation();
  const locationStatus = useLocationStatus();
  const {
    timeFormat,
    defaultCalendar,
    liveActivityEnabled,
    translationLocale,
    salahTrackingSession,
    hijriAdjustment,
  } = usePreferences();
  const summary = useDailySummary();
  const { status: prayerStatus } = useTodayPrayers();
  useEnsureKhatmLoaded();
  const { plan: khatmPlan, ayahsRead: khatmAyahsRead } = useKhatm();
  useEnsureCustomTasbeehLoaded();
  const tasbeehToday = useTasbeehUpdatedToday();
  useEnsureFridayChecklistLoaded();
  const fridayChecklistDone = useFridayChecklistForDate(useToday());
  // Adhkar widget: counts for the adhkar day (Fajr -> Fajr). Only `date` feeds the
  // sync deps, so the clock's minute tick never re-writes the snapshot by itself.
  const adhkarDate = useAdhkarClock().date;
  const { counts: adhkarCounts } = useAdhkarDayCounts(adhkarDate);
  // MOB-SEC-15: the watches read this from the snapshot and offer no Mark while
  // App Lock is on (same "on" rule as the privacy cover). A change re-syncs.
  const pinLock = usePinLock();
  const appLocked = pinLock.isReady && pinLock.isPinEnabled && pinLock.hasStoredPin;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boundaryRefreshRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncRef = useRef<(() => Promise<void>) | null>(null);

  const locale = toAppLocale(i18n.language ?? "en");
  const meaningLocale = toAppLocale(translationLocale ?? locale);

  // D14: the Hijri adjustment changes `hijri.ts` output inside the builder without
  // being a value this hook hands it, so it is a sync trigger of its own (MOB-Q-11).
  // Listing it in the `useCallback` deps below was not enough — React Compiler
  // (Metro only, not Jest) memoizes `sync` by what the callback reads and dropped it.
  const hijriKey = hijriAdjustmentSignature(hijriAdjustment);
  const listsVersion = useZikrListsVersion();

  const sync = useCallback(
    () =>
      // Serialised + latest-wins (MOB-Q-10): a sync still awaiting the content chunks
      // must never write its older snapshot over a newer one.
      runLatestSnapshotSync(async (isCurrent) => {
        if (!enabled || Platform.OS === "web") return;
        await ensureDailyHadithPool();
        // The watch tasbeeh shows the after-Salah phrases from the adhkar dataset;
        // set totals follow the user's lists (hidden items, targets, additions).
        await Promise.all([
          ensureZikrCorpus().catch(() => []),
          ensureZikrListsLoaded().catch(() => undefined),
        ]);
        if (!isCurrent()) return;
        const locationDenied = locationStatus === "denied";
        const snapshot = buildWidgetSnapshot({
          location: locationDenied ? null : location,
          locationDenied,
          locale,
          translationLocale: meaningLocale,
          calendar: defaultCalendar,
          timeFormat,
          theme: {
            isDark: scheme === "dark",
            primaryColor: colors.accent,
            followsSystem: colorMode === "system",
          },
          salahCompleted: summary.salahCompleted,
          salahTotal: summary.salahTotal,
          prayerStatus,
          streakDays: summary.streakDays,
          qazaRemaining: summary.qazaRemaining,
          qazaCompletedToday: summary.qazaCompletedToday,
          qazaTargetToday: summary.qazaTargetToday,
          khatmPlan,
          khatmAyahsRead,
          tasbeehToday: tasbeehToday
            ? { title: tasbeehToday.title, count: tasbeehToday.count, target: tasbeehToday.target }
            : null,
          fridayChecklistDone,
          afterSalahSteps: afterSalahTasbeehSteps(getZikrById),
          adhkarCounts,
          appLocked,
          t,
        });
        // TV has no widgets / watch / Live Activity — the same snapshot feeds the Android
        // TV launcher row and the Apple TV Top Shelf instead (their native sides track
        // the next-Salah windows while the app is closed).
        if (isTV()) {
          await syncTvHomeSurfaces(snapshot, t);
          return;
        }
        // Stop between native writes once a newer sync is waiting: it rewrites every surface.
        await writeWidgetSnapshot(snapshot);
        if (!isCurrent()) return;
        const snapshotJson = JSON.stringify(snapshot);
        await nativePushWearSnapshot(snapshotJson);
        if (!isCurrent()) return;
        await refreshRegisteredAndroidWidgets();
        // Exact-ish redraws at each Adhan / adhkar window / midnight while the app is closed.
        await nativeScheduleWidgetRefresh(widgetRefreshBoundaries(snapshot, new Date()));
        await nativePublishAndroidWidgetPreviews(snapshotJson);
        if (!isCurrent()) return;
        await syncLiveActivity({ snapshot, enabled: liveActivityEnabled === true });
        if (!isCurrent()) return;
        await syncOngoingNotification({
          snapshot,
          enabled: liveActivityEnabled === true,
          session: salahTrackingSession ?? null,
        });
        if (!isCurrent()) return;

        if (boundaryRefreshRef.current) clearTimeout(boundaryRefreshRef.current);
        boundaryRefreshRef.current = null;
        const trackingActive =
          liveActivityEnabled === true ||
          (salahTrackingSession?.status === "active" && !salahTrackingSession.dismissed);
        if (trackingActive && !snapshot.locationDenied) {
          const currentAt = snapshot.nextPrayer.currentPrayerAtMs;
          const nowMs = Date.now();
          const boundaries = [
            snapshot.nextPrayer.targetTimeMs,
            currentAt + LIVE_ACTIVITY_MARK_WINDOW_MS,
            currentAt + LIVE_ACTIVITY_AFTER_SALAH_WINDOW_MS,
          ].filter((time) => time > nowMs);
          const nextBoundary = Math.min(...boundaries);
          if (Number.isFinite(nextBoundary)) {
            boundaryRefreshRef.current = setTimeout(
              () => void syncRef.current?.().catch(reportSyncFailure),
              Math.max(1_000, nextBoundary - nowMs + 1_000),
            );
          }
        }
      }),
    [
      adhkarCounts,
      appLocked,
      colorMode,
      colors.accent,
      defaultCalendar,
      fridayChecklistDone,
      khatmAyahsRead,
      khatmPlan,
      liveActivityEnabled,
      salahTrackingSession,
      locale,
      location,
      locationStatus,
      meaningLocale,
      prayerStatus,
      scheme,
      summary.qazaCompletedToday,
      summary.qazaRemaining,
      summary.qazaTargetToday,
      summary.salahCompleted,
      summary.salahTotal,
      summary.streakDays,
      t,
      tasbeehToday,
      timeFormat,
      enabled,
    ],
  );

  useEffect(() => {
    syncRef.current = sync;
    return () => {
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, [sync]);

  // `hijriKey` and `listsVersion` are real triggers here, not stale-closure deps:
  // effect deps are kept as written by the compiler, so a Hijri adjustment or an
  // adhkar-list edit (hidden items, targets) re-runs the debounced sync.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hijriKey (D14) and listsVersion change module state read by the builder.
  useEffect(() => {
    if (!enabled || Platform.OS === "web") return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    let idleCancel: (() => void) | null = null;
    debounceRef.current = setTimeout(() => {
      const handle = runWhenIdle(() => {
        sync().catch(reportSyncFailure);
      });
      idleCancel = handle.cancel;
    }, WIDGET_SYNC_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (boundaryRefreshRef.current) clearTimeout(boundaryRefreshRef.current);
      idleCancel?.();
    };
  }, [enabled, sync, hijriKey, listsVersion]);
}
