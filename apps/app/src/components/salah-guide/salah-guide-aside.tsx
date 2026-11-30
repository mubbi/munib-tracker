import type { Href } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { LearnTopicAside } from "@/components/learn-guide/learn-topic-aside";
import { useContentRead } from "@/hooks/use-content-read";
import { getSalahGuideTopicsByJourney } from "@/lib/salah-guide";
import { useStore } from "@/stores/create-store";
import { salahGuideProgressStore } from "@/stores/salah-guide-progress-store";

/** Desktop aside for Salah Guide pages: progress + topic list in journey order. */
export function SalahGuideTopicAside({ currentId }: { currentId?: string }) {
  const { t } = useTranslation();
  const completedIds = useStore(salahGuideProgressStore, (s) => s.completedTopicIds);
  // Re-read per locale / overlay pack.
  const read = useContentRead();
  const topics = useMemo(
    () =>
      Object.values(read(getSalahGuideTopicsByJourney))
        .flat()
        .map((topic) => ({
          id: topic.id,
          title: topic.title,
          href: (topic.id === "adhan" ? "/salah-guide/adhan" : `/salah-guide/${topic.id}`) as Href,
        })),
    [read],
  );

  return (
    <LearnTopicAside
      title={t("salahGuide.title")}
      hubHref={"/salah-guide" as Href}
      topics={topics}
      currentId={currentId}
      completedIds={completedIds}
    />
  );
}
