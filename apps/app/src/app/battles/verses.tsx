import type { BattlesVerse } from "@munib-tracker/shared/types";
import type { Href } from "expo-router";

import {
  groupVersesInOrder,
  LEARN_VERSES_DEFAULT_ICON,
  type LearnVerseGroup,
  LearnVersesScreen,
} from "@/components/learn-guide/learn-verses-screen";
import {
  ensureBattlesContent,
  getBattlesTopic,
  getBattlesVerses,
  isBattlesContentReady,
} from "@/lib/battles";
import { routeMetadata } from "@/lib/seo/route-metadata";

/** One card per battle, in the corpus order, titled with the battle's name. */
function groupBattlesVerses(): LearnVerseGroup<BattlesVerse>[] {
  return groupVersesInOrder(
    getBattlesVerses(),
    (verse) => verse.battleId,
    (battleId) => ({
      title: getBattlesTopic(battleId)?.title ?? battleId,
      icon: LEARN_VERSES_DEFAULT_ICON,
    }),
  );
}

export default function BattlesVersesScreen() {
  return (
    <LearnVersesScreen
      namespace="battles"
      introKey="battles.versesIntro"
      introTvKey="battles.versesIntroTv"
      disclaimerKey="battles.disclaimer"
      seoPath="/battles/verses"
      backHref={"/battles" as Href}
      surface="battles"
      ensureContent={ensureBattlesContent}
      isContentReady={isBattlesContentReady}
      groupVerses={groupBattlesVerses}
    />
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/battles/verses");
