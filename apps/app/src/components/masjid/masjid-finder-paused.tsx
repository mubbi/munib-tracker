import { type Href, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/ui/empty-state";
import { useHomeMasjid } from "@/lib/masjid/home-masjid";
import { isTV } from "@/lib/platform/is-tv";

/**
 * D85: shown instead of the masjid search / detail while ops have the finder
 * switched off. The user's own iqamah times are local data, not the finder, so
 * a home masjid keeps its "Your times" way in (it is also where iqamah
 * reminders land) — never a dead end. TV edits no times (phone-only screen).
 */
export function MasjidFinderPaused() {
  const { t } = useTranslation();
  const router = useRouter();
  const home = useHomeMasjid();
  const showTimes = home != null && !isTV();
  return (
    <EmptyState
      icon={{ ios: "moon.stars.fill", android: "mosque", web: "mosque" }}
      title={t("masjids.pausedTitle")}
      description={t("masjids.pausedBody")}
      actionLabel={showTimes ? t("masjids.yourTimes") : undefined}
      onAction={showTimes ? () => router.push("/masjids/times" as Href) : undefined}
    />
  );
}
