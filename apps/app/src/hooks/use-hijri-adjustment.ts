import type { HijriAdjustment } from "@munib-tracker/shared/types";

import { type KeyedRead, useKeyedRead } from "@/hooks/use-keyed-read";
import { hijriAdjustmentSignature } from "@/lib/hijri-adjustment";
import { hijriObserverFor } from "@/lib/hijri-authority";
import { useStore } from "@/stores/create-store";
import { useLocation } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";

/**
 * The stored Hijri adjustment (D14). Its identity changes on every edit. Pass
 * it as a real argument where an API takes it; to re-run `lib/hijri.ts`
 * conversions that read it from module state, use {@link useHijriRead}.
 */
export function useHijriAdjustment(): HijriAdjustment | undefined {
  return useStore(preferencesStore, (s) => s.prefs.hijriAdjustment);
}

/**
 * Reader for `lib/hijri.ts` conversions, which read the user's adjustment (D14)
 * and the sighting observer (from the location store) from module state. The
 * reader re-keys when either changes, so a memo routed through it recomputes:
 *
 * ```ts
 * const readHijri = useHijriRead();
 * const info = useMemo(() => readHijri(() => getRamadanInfo(location, now)), [readHijri, location, now]);
 * ```
 *
 * Both stores push into `lib/hijri.ts` from module-level subscriptions that run
 * before React's, so the module state is current when this re-renders.
 */
export function useHijriRead(): KeyedRead {
  const adjustment = useHijriAdjustment();
  // Same derivation the location store feeds `setHijriObserver` with — taken
  // from the subscribed location (a bare `getHijriObserver()` call would be
  // cached for the component's lifetime by the compiler).
  const observer = hijriObserverFor(useLocation());
  return useKeyedRead(
    hijriAdjustmentSignature(adjustment),
    observer?.latitude,
    observer?.longitude,
  );
}
