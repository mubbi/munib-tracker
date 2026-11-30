import type { Href } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { LearnTopicAside } from "@/components/learn-guide/learn-topic-aside";
import { useContentRead } from "@/hooks/use-content-read";
import { getProphetsTopicsBySection } from "@/lib/prophets";
import { useStore } from "@/stores/create-store";
import { prophetsProgressStore } from "@/stores/prophets-progress-store";

/** Desktop aside for Prophets pages: progress + topic list in hub order. */
export function ProphetsTopicAside({ currentId }: { currentId?: string }) {
  const { t } = useTranslation();
  const completedIds = useStore(prophetsProgressStore, (s) => s.completedTopicIds);
  // Re-read per locale / overlay pack.
  const read = useContentRead();
  const topics = useMemo(
    () =>
      Object.values(read(getProphetsTopicsBySection))
        .flat()
        .map((topic) => ({
          id: topic.id,
          title: topic.title,
          href: `/prophets/${topic.id}` as Href,
        })),
    [read],
  );

  return (
    <LearnTopicAside
      title={t("prophets.title")}
      hubHref={"/prophets" as Href}
      topics={topics}
      currentId={currentId}
      completedIds={completedIds}
    />
  );
}
