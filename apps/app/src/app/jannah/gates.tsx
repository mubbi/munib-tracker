import type { JannahGate } from "@munib-tracker/shared/types";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  LearnColumnsGrid,
  LearnTile,
  learnColumnsFor,
  useLearnHubLayout,
} from "@/components/jannah/hub-layout";
import { HadithQuote, JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { LearnProseText, LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Card } from "@/components/ui/card";
import { IconWell } from "@/components/ui/icon-well";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { BorderWidth, Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { ensureJannahContent, getJannahGates, isJannahContentReady } from "@/lib/jannah";
import type { AppIcon } from "@/lib/names-of-allah-ui";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

const GATE_ICONS: Record<string, AppIcon> = {
  salah: { ios: "figure.stand", android: "self_improvement", web: "self_improvement" },
  charity: { ios: "banknote.fill", android: "payments", web: "payments" },
  rayyan: { ios: "moon.stars.fill", android: "nightlight", web: "nightlight" },
  jihad: { ios: "shield.fill", android: "shield", web: "shield" },
  hajj: { ios: "building.2.fill", android: "mosque", web: "mosque" },
  multiple: { ios: "door.left.hand.open", android: "door_front", web: "door_front" },
};

function GateRow({ gate, isLast }: { gate: JannahGate; isLast: boolean }) {
  const { colors, tokens } = useThemeTokens();
  const icon = GATE_ICONS[gate.id] ?? {
    ios: "door.left.hand.open",
    android: "door_front",
    web: "door_front",
  };

  return (
    <View
      style={[
        styles.gateRow,
        !isLast && {
          borderBottomColor: tokens.hairline,
          borderBottomWidth: BorderWidth.hairline,
        },
      ]}
    >
      <TvReadableBlock>
        <View style={styles.gateHead}>
          <IconWell icon={icon} tint={colors.accent} well={44} size={20} />
          <View style={styles.gateCopy}>
            <LearnProseText proseRole="title">{gate.name}</LearnProseText>
            <LearnProseText proseRole="caption" themeColor="mutedForeground">
              {gate.deedSummary}
            </LearnProseText>
          </View>
        </View>
      </TvReadableBlock>
      {gate.hadith.map((ref) => (
        <HadithQuote key={`${gate.id}-${ref.citation}`} hadith={ref} surface="accent" />
      ))}
    </View>
  );
}

export default function JannahGatesScreen() {
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry,
  } = useEnsureContent(ensureJannahContent, isJannahContentReady);
  const router = useRouter();
  const { t } = useTranslation();
  const wide = useLearnHubLayout();
  // Wide web / tablets: gate cards flow into 2–3 columns.
  const columns = learnColumnsFor(wide.contentWidth - Spacing.three * 2, { minCell: 340, max: 3 });
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);
  const gates = useMemo(() => read(getJannahGates), [read]);

  return (
    <ScreenLayout
      eyebrow={t("jannah.eyebrow")}
      title={t("jannah.gatesTitle")}
      subtitle={t("jannah.gatesSubtitle")}
      onBack={() => goBackOrReplace(router, "/jannah")}
      maxContentWidth={wide.maxContentWidth}
    >
      <Seo path="/jannah/gates" />
      <LearnContentGate ready={contentReady} error={contentError} onRetry={retry}>
        <Stagger>
          <LearnReadingChrome surface="jannah">
            <JannahCallout tone="accent">{t("jannah.gatesLead")}</JannahCallout>

            <Card>
              <SectionHeader
                title={t("jannah.gatesListTitle")}
                icon={{ ios: "door.left.hand.open", android: "door_front", web: "door_front" }}
              />
              <LearnColumnsGrid
                columns={columns}
                gap={Spacing.three}
                stackGap={0}
                style={styles.list}
              >
                {gates.map((gate, index) => (
                  <LearnTile key={gate.id} tiled={columns > 1}>
                    <GateRow gate={gate} isLast={columns > 1 || index === gates.length - 1} />
                  </LearnTile>
                ))}
              </LearnColumnsGrid>
            </Card>
          </LearnReadingChrome>

          <JannahDisclaimer />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  list: { marginTop: Spacing.two },
  gateRow: { paddingVertical: Spacing.three, gap: Spacing.three },
  gateHead: { flexDirection: "row", gap: Spacing.three, alignItems: "flex-start" },
  gateCopy: { flex: 1, gap: Spacing.one },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/jannah/gates");
