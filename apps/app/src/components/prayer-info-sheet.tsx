import type { HadithItem } from "@munib-tracker/shared/types";
import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { MadhhabNote } from "@/components/fiqh/madhhab-note";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { IconWell } from "@/components/ui/icon-well";
import { RetryCard } from "@/components/ui/retry-card";
import { Sheet } from "@/components/ui/sheet";
import { Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import {
  ensureHadithItem,
  hadithCollectionId,
  hadithExcerpt,
  PRAYER_INFO,
  type PrayerInfoId,
  type PrayerInfoReference,
} from "@/lib/prayer-info";
import {
  isPreferredWindowPrayer,
  PREFERRED_DIFFERENCE_IDS,
} from "@/lib/salah-phase/preferred-window";
import { scheduleEntryIcon } from "@/lib/schedule-ui";

type PrayerInfoSheetProps = {
  visible: boolean;
  prayerId: PrayerInfoId | null;
  onClose: () => void;
};

function ReferenceCard({
  reference,
  onNavigate,
}: {
  reference: PrayerInfoReference;
  onNavigate: (href: Href) => void;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const [hadith, setHadith] = useState<HadithItem | null | undefined>(
    reference.type === "hadith" ? undefined : null,
  );
  // Remote collections come from the CDN — a failed fetch is a retry, not an endless spinner.
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt intentionally triggers a reload
  useEffect(() => {
    if (reference.type !== "hadith") return;
    let cancelled = false;
    setHadith(undefined);
    setLoadError(null);
    ensureHadithItem(reference.id).then(
      (item) => {
        if (!cancelled) setHadith(item ?? null);
      },
      (error: unknown) => {
        if (!cancelled) setLoadError({ error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reference, attempt]);

  if (reference.type === "quran") {
    const label = t("quran.ayahRef", { surah: reference.surah, ayah: reference.ayah });
    return (
      <View style={[styles.refCard, { backgroundColor: colors.muted }]}>
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("prayerInfo.quranRef")}
        </ThemedText>
        <ThemedText type="smallBold">{label}</ThemedText>
        <Button
          label={t("prayerInfo.viewAyah")}
          variant="secondary"
          size="sm"
          trailingIcon={{ ios: "arrow.up.right", android: "open_in_new", web: "open_in_new" }}
          onPress={() =>
            onNavigate({
              pathname: "/quran/[surah]",
              params: { surah: String(reference.surah), ayah: String(reference.ayah) },
            })
          }
        />
      </View>
    );
  }

  if (loadError) {
    return <RetryCard error={loadError.error} onRetry={() => setAttempt((n) => n + 1)} />;
  }

  if (hadith === undefined) {
    return (
      <View style={[styles.refCard, { backgroundColor: colors.muted }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  if (!hadith) return null;

  return (
    <View style={[styles.refCard, { backgroundColor: colors.muted }]}>
      <ThemedText type="caption" themeColor="mutedForeground">
        {hadith.reference}
      </ThemedText>
      <ThemedText type="small" themeColor="foreground">
        {hadithExcerpt(hadith)}
      </ThemedText>
      <Button
        label={t("prayerInfo.viewHadith")}
        variant="secondary"
        size="sm"
        trailingIcon={{ ios: "arrow.up.right", android: "open_in_new", web: "open_in_new" }}
        onPress={() =>
          onNavigate({
            pathname: "/hadith/[collection]",
            params: {
              collection: hadithCollectionId(reference.id),
              q: hadith.reference,
            },
          })
        }
        style={{ borderColor: tokens.hairline }}
      />
    </View>
  );
}

export function PrayerInfoSheet({ visible, prayerId, onClose }: PrayerInfoSheetProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const router = useRouter();

  if (!prayerId) return null;

  const entry = PRAYER_INFO[prayerId];
  const icon = scheduleEntryIcon(prayerId);

  const navigate = (href: Href) => {
    onClose();
    router.push(href);
  };

  return (
    <Sheet
      accessibilityLabel={t(`prayers.${prayerId}`)}
      visible={visible}
      onClose={onClose}
      variant="bottom"
    >
      {/* The Sheet supplies its own scroll view, drag handle, and backdrop for the
          bottom variant — don't nest another ScrollView here or the two same-axis
          scrollers deadlock (content gets clipped and the drag gesture is eaten). */}
      <View style={styles.container}>
        <View style={styles.header}>
          <IconWell
            icon={icon}
            size={18}
            well={40}
            tint={colors.accent}
            background={tokens.accentSoft}
          />
          <ThemedText type="subtitle">{t(`prayers.${prayerId}`)}</ThemedText>
        </View>

        <View style={styles.section}>
          <ThemedText type="smallBold" themeColor="accent">
            {t("prayerInfo.about")}
          </ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t(`prayerInfo.${prayerId}.summary`)}
          </ThemedText>
        </View>

        <View style={styles.section}>
          <ThemedText type="smallBold" themeColor="accent">
            {t("prayerInfo.why")}
          </ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t(`prayerInfo.${prayerId}.why`)}
          </ThemedText>
        </View>

        <View style={styles.section}>
          <ThemedText type="smallBold" themeColor="accent">
            {t("prayerInfo.benefits")}
          </ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t(`prayerInfo.${prayerId}.benefits`)}
          </ThemedText>
        </View>

        {isPreferredWindowPrayer(prayerId) ? (
          <View style={styles.section}>
            <ThemedText type="smallBold" themeColor="accent">
              {t("prayerWindow.preferred.title")}
            </ThemedText>
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("prayerWindow.preferred.sheetHint")}
            </ThemedText>
            <MadhhabNote id={PREFERRED_DIFFERENCE_IDS[prayerId]} />
          </View>
        ) : null}

        {entry?.refs.length ? (
          <View style={styles.section}>
            <ThemedText type="smallBold" themeColor="accent">
              {t("prayerInfo.references")}
            </ThemedText>
            <View style={styles.refs}>
              {entry.refs.map((ref) => (
                <ReferenceCard
                  key={ref.type === "hadith" ? ref.id : `quran-${ref.surah}-${ref.ayah}`}
                  reference={ref}
                  onNavigate={navigate}
                />
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.three,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    marginBottom: Spacing.one,
  },
  section: {
    gap: Spacing.oneHalf,
  },
  refs: {
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  refCard: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
});
