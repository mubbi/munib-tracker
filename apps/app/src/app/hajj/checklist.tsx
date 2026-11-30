import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PilgrimageChecklistView } from "@/components/hajj/pilgrimage-checklist-view";
import { useLearnHubLayout } from "@/components/jannah/hub-layout";
import { JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Stagger } from "@/components/ui/stagger";
import { useContentRead } from "@/hooks/use-content-read";
import { getHajjChecklistItems } from "@/lib/hajj-guide";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";
import {
  useEnsureHajjChecklistLoaded,
  useHajjChecklist,
  useHajjChecklistActions,
} from "@/stores/hajj-checklist-store";

export default function HajjChecklistScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const wide = useLearnHubLayout();
  useEnsureHajjChecklistLoaded();
  const done = useHajjChecklist();
  const { toggle, reset } = useHajjChecklistActions();
  // Re-read when the language changes or an overlay pack lands.
  const read = useContentRead();
  const items = useMemo(() => read(getHajjChecklistItems), [read]);

  return (
    <ScreenLayout
      eyebrow={t("hajj.eyebrow")}
      title={t("hajj.hajjChecklistTitle")}
      subtitle={t("hajj.hajjChecklistSubtitle")}
      onBack={() => goBackOrReplace(router, "/hajj" as Href)}
      maxContentWidth={wide.maxContentWidth}
    >
      <Seo path="/hajj/checklist" />
      <Stagger>
        <JannahCallout tone="info">{t("hajj.hajjChecklistIntro")}</JannahCallout>
        <PilgrimageChecklistView
          items={items}
          done={done}
          onToggle={(id) => void toggle(id)}
          onReset={() => void reset()}
        />
        <JannahDisclaimer textKey="hajj.disclaimer" />
      </Stagger>
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/hajj/checklist");
