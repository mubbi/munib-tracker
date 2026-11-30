import type { Href } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { LearnTopicAside } from "@/components/learn-guide/learn-topic-aside";
import { useContentRead } from "@/hooks/use-content-read";
import { getAqeedahTopicsBySection } from "@/lib/aqeedah";
import { aqeedahProgressStore } from "@/stores/aqeedah-progress-store";
import { useStore } from "@/stores/create-store";

/** Desktop aside for Aqeedah pages: progress + topic list in hub order. */
export function AqeedahTopicAside({ currentId }: { currentId?: string }) {
  const { t } = useTranslation();
  const completedIds = useStore(aqeedahProgressStore, (s) => s.completedTopicIds);
  // Re-read per locale / overlay pack.
  const read = useContentRead();
  const topics = useMemo(
    () =>
      Object.values(read(getAqeedahTopicsBySection))
        .flat()
        .map((topic) => ({
          id: topic.id,
          title: topic.title,
          href: `/aqeedah/${topic.id}` as Href,
        })),
    [read],
  );

  return (
    <LearnTopicAside
      title={t("aqeedah.title")}
      hubHref={"/aqeedah" as Href}
      topics={topics}
      currentId={currentId}
      completedIds={completedIds}
    />
  );
}
