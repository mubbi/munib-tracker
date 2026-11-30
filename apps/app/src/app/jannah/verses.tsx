import type { JannahVerseEntry } from "@munib-tracker/shared/types";
import type { SymbolViewProps } from "expo-symbols";
import type { TFunction } from "i18next";

import {
  groupVersesByOrder,
  type LearnVerseGroup,
  LearnVersesScreen,
} from "@/components/learn-guide/learn-verses-screen";
import { ensureJannahContent, getJannahVerses, isJannahContentReady } from "@/lib/jannah";
import { routeMetadata } from "@/lib/seo/route-metadata";

type JannahVerseTheme = JannahVerseEntry["theme"];

const THEME_ORDER: readonly JannahVerseTheme[] = [
  "description",
  "reward",
  "ranks",
  "mercy",
  "supplication",
];

const THEME_ICONS: Record<JannahVerseTheme, SymbolViewProps["name"]> = {
  description: { ios: "leaf.fill", android: "park", web: "park" },
  reward: { ios: "gift.fill", android: "card_giftcard", web: "card_giftcard" },
  ranks: { ios: "stairs", android: "stairs", web: "stairs" },
  mercy: { ios: "heart.fill", android: "favorite", web: "favorite" },
  supplication: {
    ios: "hands.and.sparkles.fill",
    android: "volunteer_activism",
    web: "volunteer_activism",
  },
};

/** One card per theme, in a fixed order; empty themes are skipped. */
function groupJannahVerses(t: TFunction): LearnVerseGroup<JannahVerseEntry>[] {
  return groupVersesByOrder(
    getJannahVerses(),
    THEME_ORDER,
    (verse) => verse.theme,
    (theme) => ({ title: t(`jannah.verseTheme.${theme}`), icon: THEME_ICONS[theme] }),
  );
}

export default function JannahVersesScreen() {
  return (
    <LearnVersesScreen
      namespace="jannah"
      introKey="jannah.versesLead"
      introTvKey="jannah.versesLeadTv"
      seoPath="/jannah/verses"
      backHref="/jannah"
      surface="jannah"
      ensureContent={ensureJannahContent}
      isContentReady={isJannahContentReady}
      groupVerses={groupJannahVerses}
    />
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/jannah/verses");
