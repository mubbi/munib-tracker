import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { QuizPlayer } from "@/components/quiz/quiz-player";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Button } from "@/components/ui/button";
import { Stagger } from "@/components/ui/stagger";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { ensureLastDayContent, getLastDayQuiz, isLastDayContentReady } from "@/lib/last-day";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

export default function LastDayQuizScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry: retryContent,
  } = useEnsureContent(ensureLastDayContent, isLastDayContentReady);
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);
  const questions = useMemo(() => read(getLastDayQuiz), [read]);

  return (
    <ScreenLayout
      eyebrow={t("lastDay.eyebrow")}
      title={t("lastDay.quizTitle")}
      subtitle={t("lastDay.quizSubtitle")}
      onBack={() => goBackOrReplace(router, "/last-day" as Href)}
    >
      <Seo path="/last-day/quiz" />
      <LearnContentGate ready={contentReady} error={contentError} onRetry={retryContent}>
        <Stagger>
          <QuizPlayer
            questions={questions}
            intro={<JannahCallout tone="info">{t("lastDay.quizIntro")}</JannahCallout>}
            completeActions={
              <Button
                label={t("lastDay.timelineTitle")}
                variant="secondary"
                fullWidth
                onPress={() => router.push("/last-day/timeline" as Href)}
              />
            }
            footer={<JannahDisclaimer textKey="lastDay.disclaimer" />}
          />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/last-day/quiz");
