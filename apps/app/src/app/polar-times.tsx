import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { RulingCompare } from "@/components/fiqh/ruling-compare";
import { PolarCouncilPositions } from "@/components/polar/polar-council-positions";
import { PolarHadithCard } from "@/components/polar/polar-hadith-card";
import { PolarMethodList } from "@/components/polar/polar-method-list";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Spacing } from "@/constants/theme";
import { useMadhhabFor } from "@/hooks/use-madhhab";
import { useToday } from "@/hooks/use-today";
import { screenDifferences } from "@/lib/fiqh/screen-differences";
import { goBackOrReplace } from "@/lib/navigation";
import {
  locationPolarMethod,
  locationPolarOutlook,
  type PolarDayKind,
  polarMethodPreviews,
} from "@/lib/polar-times";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { settingHref } from "@/lib/settings/routes";
import { prayerDayAnchor } from "@/lib/time";
import { useLocation } from "@/stores/location-store";

const KIND_ICON = {
  normal: { ios: "checkmark.circle.fill", android: "check_circle", web: "check_circle" },
  noTrueNight: { ios: "moon.haze.fill", android: "nights_stay", web: "nights_stay" },
  midnightSun: { ios: "sun.max.fill", android: "light_mode", web: "light_mode" },
  polarNight: { ios: "moon.stars.fill", android: "nightlight", web: "nightlight" },
} as const satisfies Record<PolarDayKind, { ios: string; android: string; web: string }>;

const HIGH_LATITUDE_RULE_HREF = settingHref("prayer-times.highLatitudeRule") as Href;
const LOCATION_HREF = settingHref("prayer-times.location") as Href;

/**
 * Salah times in polar regions: what is happening at the user's place today,
 * the hadith scholars build on (from the dataset), the four schools and the
 * councils side by side, and each estimation method with today's resulting
 * times and a way to choose it. The app presents the evidence and the chosen
 * method — it issues no fatwa. Every claim: `docs/proofs/polar-salah-times.md`.
 */
export default function PolarTimesScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const location = useLocation();
  const today = useToday();
  const school = useMadhhabFor("salah");

  const hasLocation = location.source !== "default";
  const { outlook, previews } = useMemo(() => {
    // Noon of the local day: a stable anchor for the place's prayer day.
    const anchor = prayerDayAnchor(new Date(`${today}T12:00:00`), location.timeZone);
    return {
      outlook: locationPolarOutlook(location, anchor),
      previews: polarMethodPreviews(location, anchor),
    };
  }, [location, today]);

  const kind: PolarDayKind = hasLocation ? outlook.today.kind : "normal";
  const estimating = locationPolarMethod(location) !== "unavailable";
  const missing = outlook.today.missing
    .map((id) => t(`prayers.${id}`))
    .join(t("polar.listSeparator"));
  const polarToday = kind === "midnightSun" || kind === "polarNight";
  const [difference] = screenDifferences("/polar-times");

  return (
    <ScreenLayout
      eyebrow={t("polar.guide.eyebrow")}
      title={t("polar.guide.title")}
      subtitle={t("polar.guide.subtitle")}
      onBack={() => goBackOrReplace(router, settingHref("prayer-times.polarMethod") as Href)}
      readingProgress
    >
      <Seo path="/polar-times" />
      <Stagger>
        <Card padding="four" testID="polar-today">
          <SectionHeader
            title={t("polar.guide.today.title")}
            icon={KIND_ICON[kind]}
            subtitle={hasLocation ? location.label : undefined}
            badge={
              <Pill label={t(`polar.kind.${kind}`)} tone={kind === "normal" ? "success" : "info"} />
            }
          />
          {hasLocation ? (
            <TvReadableBlock>
              <View style={styles.prose}>
                <ThemedText type="default">{t(`polar.guide.today.${kind}`)}</ThemedText>
                {polarToday && missing ? (
                  <ThemedText type="small" themeColor="mutedForeground">
                    {t("polar.guide.today.missing", { list: missing })}
                  </ThemedText>
                ) : null}
                {polarToday ? (
                  <ThemedText type="small" themeColor="mutedForeground">
                    {estimating
                      ? t("polar.guide.today.usingMethod", {
                          method: t(`polar.method.${locationPolarMethod(location)}`),
                        })
                      : t("polar.guide.today.usingNone")}
                  </ThemedText>
                ) : null}
                {kind === "normal" && outlook.affectedDaysAhead ? (
                  <ThemedText type="small" themeColor="mutedForeground">
                    {t("polar.guide.today.upcoming")}
                  </ThemedText>
                ) : null}
              </View>
            </TvReadableBlock>
          ) : (
            <Callout
              tone="warning"
              action={{
                label: t("location.setLocation"),
                onPress: () => router.push(LOCATION_HREF),
              }}
            >
              {t("polar.guide.today.noLocation")}
            </Callout>
          )}
          {kind === "noTrueNight" ? (
            <Button
              label={t("polar.guide.today.highLatitudeRule")}
              variant="secondary"
              size="sm"
              onPress={() => router.push(HIGH_LATITUDE_RULE_HREF)}
              style={styles.action}
            />
          ) : null}
        </Card>

        <Card padding="four">
          <SectionHeader
            title={t("polar.guide.hadith.title")}
            icon={{ ios: "quote.opening", android: "format_quote", web: "format_quote" }}
          />
          <TvReadableBlock>
            <ThemedText type="small" themeColor="mutedForeground" style={styles.intro}>
              {t("polar.guide.hadith.intro")}
            </ThemedText>
          </TvReadableBlock>
          <PolarHadithCard />
        </Card>

        <Card padding="four">
          <SectionHeader
            title={t("polar.guide.schools.title")}
            icon={{ ios: "books.vertical.fill", android: "menu_book", web: "menu_book" }}
          />
          <TvReadableBlock>
            <ThemedText type="small" themeColor="mutedForeground" style={styles.intro}>
              {t("polar.guide.schools.intro")}
            </ThemedText>
          </TvReadableBlock>
          {difference ? <RulingCompare id={difference} highlight={school} /> : null}
        </Card>

        <Card padding="four">
          <SectionHeader
            title={t("polar.guide.councils.title")}
            icon={{
              ios: "building.columns.fill",
              android: "account_balance",
              web: "account_balance",
            }}
          />
          <TvReadableBlock>
            <ThemedText type="small" themeColor="mutedForeground" style={styles.intro}>
              {t("polar.guide.councils.intro")}
            </ThemedText>
          </TvReadableBlock>
          <PolarCouncilPositions />
        </Card>

        <Card padding="four">
          <SectionHeader
            title={t("polar.guide.methods.title")}
            icon={{ ios: "clock.fill", android: "schedule", web: "schedule" }}
          />
          <TvReadableBlock>
            <ThemedText type="small" themeColor="mutedForeground" style={styles.intro}>
              {polarToday ? t("polar.guide.methods.intro") : t("polar.guide.methods.introNormal")}
            </ThemedText>
          </TvReadableBlock>
          <PolarMethodList previews={previews} timeZone={location.timeZone} />
          <TvReadableBlock>
            <View style={styles.notes}>
              <ThemedText type="caption" themeColor="mutedForeground">
                {t("polar.guide.methods.fasting")}
              </ThemedText>
              <ThemedText type="caption" themeColor="mutedForeground">
                {t("polar.guide.methods.autoQaza")}
              </ThemedText>
            </View>
          </TvReadableBlock>
        </Card>

        <Callout tone="accent" title={t("polar.guide.masjid.title")} testID="polar-masjid">
          {t("polar.guide.masjid.body")}
        </Callout>
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.disclaimer}>
          {t("fiqh.disclaimer")}
        </ThemedText>
      </Stagger>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  prose: { gap: Spacing.two },
  intro: { marginBottom: Spacing.three },
  action: { marginTop: Spacing.three, alignSelf: "flex-start" },
  notes: { gap: Spacing.one, marginTop: Spacing.three },
  disclaimer: { textAlign: "center" },
});

export const generateMetadata = routeMetadata("/polar-times");
