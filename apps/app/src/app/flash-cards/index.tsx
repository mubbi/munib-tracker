import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { FlashCardPlayer } from "@/components/flash-cards/flash-card-player";
import { JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Stagger } from "@/components/ui/stagger";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useMadhhab } from "@/hooks/use-madhhab";
import { ensureFlashCardContent, getFlashCardPool, type StudyMcq } from "@/lib/flash-cards";
import { tTv } from "@/lib/i18n/t-tv";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

export default function FlashCardsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  // Warms the lazy corpora (never cancelled on unmount, see useEnsureContent);
  // `version` bumps once they settle so the pool is rebuilt with them (MOB-Q-12).
  const { ready, version } = useEnsureContent(ensureFlashCardContent);
  const read = useContentRead(version);

  // School-dependent cards follow "My madhhab" (NF-3.0a).
  const { schoolFor } = useMadhhab();
  const pool: StudyMcq[] = useMemo(
    () => read(() => getFlashCardPool((key) => t(key), schoolFor)),
    [read, t, schoolFor],
  );

  return (
    <ScreenLayout
      readingProgress
      eyebrow={t("flashCards.eyebrow")}
      title={t("flashCards.title")}
      subtitle={t("flashCards.subtitle")}
      onBack={() => goBackOrReplace(router, "/" as Href)}
    >
      <Seo path="/flash-cards" />
      <LearnContentGate ready={ready || pool.length > 0}>
        <Stagger>
          <FlashCardPlayer
            pool={pool}
            intro={
              <JannahCallout tone="info">
                {tTv(t, "flashCards.intro", "flashCards.introTv")}
              </JannahCallout>
            }
            footer={<JannahDisclaimer textKey="flashCards.disclaimer" />}
          />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/flash-cards");
