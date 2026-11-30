import type { LastDayVerseEntry } from "@munib-tracker/shared/types";
import type { Href } from "expo-router";
import type { TFunction } from "i18next";

import {
  groupVersesInOrder,
  LEARN_VERSES_DEFAULT_ICON,
  type LearnVerseGroup,
  LearnVersesScreen,
} from "@/components/learn-guide/learn-verses-screen";
import { ensureLastDayContent, getLastDayVerses, isLastDayContentReady } from "@/lib/last-day";
import { routeMetadata } from "@/lib/seo/route-metadata";

/** One card per theme, in the corpus order. */
function groupLastDayVerses(t: TFunction): LearnVerseGroup<LastDayVerseEntry>[] {
  return groupVersesInOrder(
    getLastDayVerses(),
    (verse) => verse.theme,
    (theme) => ({ title: t(`lastDay.verseTheme.${theme}`), icon: LEARN_VERSES_DEFAULT_ICON }),
  );
}

export default function LastDayVersesScreen() {
  return (
    <LearnVersesScreen
      namespace="lastDay"
      introKey="lastDay.versesIntro"
      introTvKey="lastDay.versesIntroTv"
      disclaimerKey="lastDay.disclaimer"
      seoPath="/last-day/verses"
      backHref={"/last-day" as Href}
      surface="last_day"
      ensureContent={ensureLastDayContent}
      isContentReady={isLastDayContentReady}
      groupVerses={groupLastDayVerses}
    />
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/last-day/verses");
