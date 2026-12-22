import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { PublicKhatmBrowser } from "@/components/circles/khatm/public-khatm-browser";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

/** D90: browse and join public group khatms (signed-in accounts). */
export default function DiscoverKhatmsScreen() {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <ScreenLayout
      eyebrow={t("khatmGroups.eyebrow")}
      title={t("khatmGroups.browse.title")}
      subtitle={t("khatmGroups.browse.subtitle")}
      onBack={() => goBackOrReplace(router, "/khatm-groups")}
    >
      <Seo path="/khatm-groups/discover" index={false} />
      <PublicKhatmBrowser />
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/khatm-groups/discover");
