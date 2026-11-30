import { useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { StyleProp, ViewStyle } from "react-native";

import { Callout } from "@/components/ui/callout";
import { useToday } from "@/hooks/use-today";
import { locationPolarMethod, locationPolarOutlook } from "@/lib/polar-times";
import { prayerDayAnchor } from "@/lib/time";
import { useLocation } from "@/stores/location-store";

/** Route of the polar-regions guide. */
export const POLAR_GUIDE_HREF = "/polar-times";

/**
 * Inline note under the day's times when today is a polar-region day at the
 * user's place: what is happening, whether the times shown are estimates, and
 * one link to the guide. Renders nothing on a normal day or before a real
 * location is set.
 */
export function PolarTimesNote({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { t } = useTranslation();
  const location = useLocation();
  const today = useToday();

  const kind = useMemo(() => {
    if (location.source === "default") return "normal";
    // Noon of the local day: a stable anchor for the place's prayer day.
    const anchor = prayerDayAnchor(new Date(`${today}T12:00:00`), location.timeZone);
    return locationPolarOutlook(location, anchor).today.kind;
  }, [location, today]);

  if (kind === "normal") return null;

  const estimating = locationPolarMethod(location) !== "unavailable";
  const body =
    kind === "noTrueNight"
      ? t("polar.note.noTrueNight")
      : t(`polar.note.${kind}${estimating ? "" : "Unavailable"}`);

  return (
    <Callout
      tone="info"
      title={t(`polar.kind.${kind}`)}
      action={{ label: t("polar.note.link"), onPress: () => router.push(POLAR_GUIDE_HREF) }}
      style={style}
      testID="polar-times-note"
    >
      {body}
    </Callout>
  );
}
