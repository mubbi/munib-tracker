import { getLocalDateString, parseLocalDateString } from "@munib-tracker/shared/utils";
import { useMemo } from "react";

import { useNow } from "@/hooks/use-now";
import { computeLocationPrayerTimes } from "@/lib/location";
import { useLocation } from "@/stores/location-store";

/**
 * Today's Isha on this device (on-device adhan times). Partner reminders are
 * shown only after it — the server has no prayer times (docs/CIRCLES.md).
 * `null` when it can't be computed (e.g. extreme latitudes).
 */
export function useIshaToday(): { now: Date; isha: Date | null } {
  const location = useLocation();
  const now = useNow();
  // Recompute once per local day (and when the location changes).
  const day = getLocalDateString(now);
  const isha = useMemo(() => ishaForDay(location, day), [location, day]);
  return { now, isha };
}

/** Isha on the local `day` at `location`, or null when it can't be computed. */
function ishaForDay(location: Parameters<typeof computeLocationPrayerTimes>[0], day: string) {
  try {
    const noon = parseLocalDateString(day);
    noon.setHours(12, 0, 0, 0);
    const times = computeLocationPrayerTimes(location, noon);
    return Number.isNaN(times.isha.getTime()) ? null : times.isha;
  } catch {
    return null;
  }
}
