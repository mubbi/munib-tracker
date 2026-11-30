import { useEffect } from "react";
import { AppState } from "react-native";

import { type AutoQazaDeliver, nextAutoQazaCheckAt, runAutoQazaPass } from "@/lib/auto-qaza/run";
import { captureAppException } from "@/lib/sentry";
import { useStore } from "@/stores/create-store";
import { locationStore } from "@/stores/location-store";
import { preferencesStore, usePreferencesReady } from "@/stores/preferences-store";
import { trackerStore } from "@/stores/tracker-store";

/** Small delay past a window's end so the pass sees it as ended. */
const AFTER_END_MS = 1_000;
/** setTimeout overflows past ~24.8 days; re-arm well before that. */
const MAX_TIMER_MS = 12 * 60 * 60 * 1000;

/**
 * Drives the opt-in auto-qaza pass: on launch, on every foreground, whenever its
 * inputs change, and at each fard's end while the app stays open. The pass is a
 * no-op (one storage read) while the setting is off. `active` is false until
 * onboarding is done.
 */
export function useAutoQaza(deliver: AutoQazaDeliver, active = true): void {
  const prefsReady = usePreferencesReady();
  const locationReady = useStore(locationStore, (s) => s.isReady);
  const trackerReady = useStore(trackerStore, (s) => s.isReady);
  const enabled = useStore(preferencesStore, (s) => s.prefs.autoQazaMissed === true);
  const excused = useStore(preferencesStore, (s) => s.prefs.activeExcusedReason ?? null);
  const location = useStore(locationStore, (s) => s.location);

  useEffect(() => {
    if (!active || !prefsReady || !locationReady || !trackerReady) return;
    void [enabled, excused, location];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
    };

    const run = () => {
      // A timer from a pass that overlapped teardown must not start another one.
      if (disposed) return;
      clearTimer();
      runAutoQazaPass({ deliver })
        .catch((error) => {
          captureAppException(error, { tags: { area: "auto-qaza" } });
        })
        .finally(() => {
          if (!disposed) arm();
        });
    };

    // Overlapping passes (mount + foreground) each re-arm when they settle: replace
    // the previous timer instead of orphaning it past teardown (MOB-Q-25).
    const arm = () => {
      clearTimer();
      const next = nextAutoQazaCheckAt();
      if (!next) return;
      const delay = Math.min(Math.max(0, next.getTime() - Date.now()) + AFTER_END_MS, MAX_TIMER_MS);
      // An invalid instant would give a NaN delay, which fires at once: a tight
      // run → arm loop. Windows only carry real end times, so this is a backstop.
      if (!Number.isFinite(delay)) return;
      timer = setTimeout(run, delay);
    };

    run();
    const sub = AppState.addEventListener("change", (status) => {
      if (status === "active") run();
    });
    return () => {
      disposed = true;
      clearTimer();
      sub.remove();
    };
  }, [active, prefsReady, locationReady, trackerReady, enabled, excused, location, deliver]);
}
