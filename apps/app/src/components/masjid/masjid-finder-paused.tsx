import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/ui/empty-state";

/** D85: shown instead of the masjid search / detail while ops have the finder switched off. */
export function MasjidFinderPaused() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={{ ios: "moon.stars.fill", android: "mosque", web: "mosque" }}
      title={t("masjids.pausedTitle")}
      description={t("masjids.pausedBody")}
    />
  );
}
