import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  ContentInlineLink,
  ContentInlineLinkGroup,
} from "@/components/content/content-inline-link";
import { JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { LearnTopicAside } from "@/components/learn-guide/learn-topic-aside";
import { LearnSplitLayout, useLearnWideLayout } from "@/components/learn-guide/learn-wide-layout";
import { LearnProseText, LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { goBackOrReplace } from "@/lib/navigation";
import {
  ensureSahabaContent,
  getBattlesFigureIdForSahaba,
  getSahabaProfile,
  getSahabaProfiles,
  getSahabaProfilesByCategory,
  isSahabaContentReady,
} from "@/lib/sahaba";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { articleSchema } from "@/lib/seo/structured-data";

export function generateStaticParams(): Array<{ id: string }> {
  // Prefer cached English ids; fall back to known set when content not yet loaded.
  const profiles = getSahabaProfiles();
  if (profiles.length > 0) return profiles.map((profile) => ({ id: profile.id }));
  return [
    "abu-bakr",
    "umar",
    "uthman",
    "ali",
    "talha",
    "zubayr",
    "abd-al-rahman-ibn-awf",
    "saad-ibn-abi-waqqas",
    "saeed-ibn-zayd",
    "abu-ubaydah",
    "hamza",
    "zayd-ibn-haritha",
    "jafar-ibn-abi-talib",
    "abbas-ibn-abd-al-muttalib",
    "hasan-ibn-ali",
    "husayn-ibn-ali",
    "khadijah",
    "aisha",
    "fatimah",
    "hafsa",
    "umm-salama",
    "sumayyah",
    "nusaybah",
    "bilal",
    "salman-al-farisi",
    "abu-dharr",
    "musab-ibn-umayr",
    "abdullah-ibn-masud",
    "abu-hurayrah",
    "khalid-ibn-al-walid",
  ].map((id) => ({ id }));
}

export default function SahabaProfileScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { id } = useLocalSearchParams<{ id: string }>();
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry: retryContent,
  } = useEnsureContent(ensureSahabaContent, isSahabaContentReady);
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);

  const profile = useMemo(
    () => (contentReady ? read(() => getSahabaProfile(id)) : undefined),
    [id, read, contentReady],
  );
  const battlesFigureId = profile ? getBattlesFigureIdForSahaba(profile.id) : undefined;
  const paragraphs = profile?.body.split("\n\n") ?? [];

  const detailPath = profile ? `/sahaba/${profile.id}` : "/sahaba";
  const crumbs = profile
    ? [
        { name: t("tabs.home"), path: "/" },
        { name: t("sahaba.title"), path: "/sahaba" },
        { name: profile.name, path: detailPath },
      ]
    : undefined;

  const { split, maxContentWidth } = useLearnWideLayout();
  const categoryPeers = useMemo(() => {
    const category = profile?.categories[0];
    if (!category) return [];
    return (read(getSahabaProfilesByCategory)[category] ?? []).map((peer) => ({
      id: peer.id,
      title: peer.name,
      href: `/sahaba/${peer.id}` as Href,
    }));
  }, [profile, read]);

  if (contentReady && !profile) {
    return (
      <ScreenLayout
        eyebrow={t("sahaba.eyebrow")}
        title={t("sahaba.title")}
        onBack={() => goBackOrReplace(router, "/sahaba" as Href)}
      >
        <EmptyState
          icon={{ ios: "person", android: "person", web: "person" }}
          title={t("sahaba.notFound")}
          actionLabel={t("sahaba.title")}
          onAction={() => router.replace("/sahaba" as Href)}
        />
      </ScreenLayout>
    );
  }

  const headerCard = profile ? (
    <Card>
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          {profile.arabicName ? (
            <ThemedText type="arabic" style={styles.arabicName}>
              {profile.arabicName}
            </ThemedText>
          ) : null}
          <ThemedText type="smallBold">{profile.name}</ThemedText>
          {profile.epithet ? (
            <ThemedText type="caption" themeColor="mutedForeground">
              {profile.epithet}
            </ThemedText>
          ) : null}
        </View>
        {profile.lifespan ? (
          <Pill
            label={profile.lifespan}
            compact
            color={colors.mutedForeground}
            background={colors.muted}
          />
        ) : null}
      </View>

      <View style={styles.tags}>
        {profile.categories.map((category) => (
          <Pill
            key={category}
            label={t(`sahaba.category.${category}`)}
            compact
            color={colors.accentText}
            background={tokens.accentSoft}
          />
        ))}
      </View>

      <JannahCallout tone="info">{profile.summary}</JannahCallout>
    </Card>
  ) : null;
  const relatedCard = profile ? (
    <Card>
      <SectionHeader
        title={t("sahaba.relatedTitle")}
        icon={{ ios: "link", android: "link", web: "link" }}
      />
      <ContentInlineLinkGroup>
        {battlesFigureId ? (
          <ContentInlineLink
            label={t("sahaba.linkBattlesFigures")}
            onPress={() => router.push(`/battles/figures?focus=${battlesFigureId}` as Href)}
          />
        ) : null}
        <ContentInlineLink
          label={t("sahaba.linkSeerah")}
          onPress={() => router.push("/seerah" as Href)}
        />
        <ContentInlineLink
          label={t("sahaba.linkHistory")}
          onPress={() => router.push("/history" as Href)}
        />
      </ContentInlineLinkGroup>
    </Card>
  ) : null;

  return (
    <ScreenLayout
      eyebrow={t("sahaba.eyebrow")}
      title={profile?.name ?? t("sahaba.title")}
      subtitle={profile?.epithet}
      onBack={() => goBackOrReplace(router, "/sahaba" as Href)}
      maxContentWidth={maxContentWidth}
    >
      <Seo
        path={detailPath}
        title={profile?.name}
        description={profile?.summary}
        breadcrumbs={crumbs}
        jsonLd={
          profile
            ? articleSchema({
                headline: profile.name,
                description: profile.summary,
                path: detailPath,
              })
            : undefined
        }
      />
      <LearnContentGate ready={contentReady} error={contentError} onRetry={retryContent}>
        {profile ? (
          <LearnReadingChrome
            surface="battles"
            listenText={[profile.summary, profile.body].filter(Boolean).join("\n\n")}
          >
            <LearnSplitLayout
              aside={
                <>
                  {headerCard}
                  {profile.categories[0] ? (
                    <LearnTopicAside
                      title={t(`sahaba.category.${profile.categories[0]}`)}
                      hubHref={"/sahaba" as Href}
                      topics={categoryPeers}
                      currentId={profile.id}
                    />
                  ) : null}
                  {relatedCard}
                </>
              }
            >
              <Stagger>
                {split ? null : headerCard}

                <Card>
                  <SectionHeader
                    title={t("sahaba.profileBodyTitle")}
                    icon={{ ios: "text.book.closed", android: "article", web: "article" }}
                  />
                  <View style={styles.body}>
                    {paragraphs.map((paragraph) => (
                      // TV: each paragraph is a D-pad stop so the biography scrolls by remote.
                      <TvReadableBlock key={paragraph.slice(0, 24)}>
                        <LearnProseText>{paragraph}</LearnProseText>
                      </TvReadableBlock>
                    ))}
                  </View>
                </Card>

                {split ? null : relatedCard}

                <JannahDisclaimer textKey="sahaba.disclaimer" />
              </Stagger>
            </LearnSplitLayout>
          </LearnReadingChrome>
        ) : null}
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: Spacing.two,
    marginBottom: Spacing.three,
  },
  titleBlock: { flex: 1, gap: Spacing.one },
  arabicName: { fontSize: 22, lineHeight: 34 },
  tags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
    marginBottom: Spacing.three,
  },
  body: { gap: Spacing.three, marginTop: Spacing.two },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/sahaba/[id]");
