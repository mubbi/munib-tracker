import type { JahannamVerseEntry } from "@munib-tracker/shared/types";
import type { Href } from "expo-router";
import type { SymbolViewProps } from "expo-symbols";
import type { TFunction } from "i18next";

import {
  groupVersesByOrder,
  type LearnVerseGroup,
  LearnVersesScreen,
} from "@/components/learn-guide/learn-verses-screen";
import { ensureJahannamContent, getJahannamVerses, isJahannamContentReady } from "@/lib/jahannam";
import { routeMetadata } from "@/lib/seo/route-metadata";

type JahannamVerseTheme = JahannamVerseEntry["theme"];

const THEME_ORDER: readonly JahannamVerseTheme[] = [
  "warnings",
  "mercy",
  "repentance",
  "accountability",
  "justice",
  "hope",
];

const THEME_ICONS: Record<JahannamVerseTheme, SymbolViewProps["name"]> = {
  warnings: { ios: "exclamationmark.triangle.fill", android: "warning", web: "warning" },
  mercy: { ios: "heart.fill", android: "favorite", web: "favorite" },
  repentance: { ios: "arrow.uturn.backward.circle.fill", android: "undo", web: "undo" },
  accountability: { ios: "scalemass.fill", android: "balance", web: "balance" },
  justice: { ios: "checkmark.seal.fill", android: "verified", web: "verified" },
  hope: { ios: "sparkles", android: "auto_awesome", web: "auto_awesome" },
};

/** One card per theme, in a fixed order; empty themes are skipped. */
function groupJahannamVerses(t: TFunction): LearnVerseGroup<JahannamVerseEntry>[] {
  return groupVersesByOrder(
    getJahannamVerses(),
    THEME_ORDER,
    (verse) => verse.theme,
    (theme) => ({ title: t(`jahannam.verseTheme.${theme}`), icon: THEME_ICONS[theme] }),
  );
}

export default function JahannamVersesScreen() {
  return (
    <LearnVersesScreen
      namespace="jahannam"
      introKey="jahannam.versesLead"
      introTvKey="jahannam.versesLeadTv"
      disclaimerKey="jahannam.disclaimer"
      seoPath="/jahannam/verses"
      backHref={"/jahannam" as Href}
      surface="jahannam"
      ensureContent={ensureJahannamContent}
      isContentReady={isJahannamContentReady}
      groupVerses={groupJahannamVerses}
    />
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/jahannam/verses");
