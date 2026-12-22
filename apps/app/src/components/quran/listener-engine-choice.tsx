import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";

import { ChoiceList } from "@/components/settings/choice-list";
import { ThemedText } from "@/components/themed-text";
import { engineDownloadMb } from "@/constants/recitation-models";
import { Spacing } from "@/constants/theme";
import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import type { EngineId } from "@/lib/quran-companion/types";

/**
 * Whether people may pick the listener here. The web serves only the
 * recommended listener from this site (no CORS on GitHub release assets), and a
 * device that can't run either has nothing to choose.
 */
export function canChooseListenerEngine(listener: ListenerState): boolean {
  return Platform.OS !== "web" && listener.status !== "unsupported";
}

/**
 * Before anything is downloaded, practice offers both listeners next to the
 * download (not only in Settings), so people know there is an alternate if the
 * recommended one won't download or run. Hidden while a download runs and once
 * a listener is installed — switching then deletes it, which Settings confirms.
 */
export function shouldOfferListenerChoice(listener: ListenerState): boolean {
  return (
    canChooseListenerEngine(listener) &&
    listener.manifest == null &&
    (listener.status === "not-downloaded" || listener.status === "failed")
  );
}

/** Recommended / alternate listener radio list, with the size of each download. */
export function ListenerEngineChoice({
  value,
  onChange,
  title,
}: {
  value: EngineId;
  onChange: (engine: EngineId) => void;
  /** A heading above the list (the practice screens; Settings has its own section). */
  title?: string;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      {title ? (
        <ThemedText type="smallBold" accessibilityRole="header">
          {title}
        </ThemedText>
      ) : null}
      <ChoiceList
        items={[
          {
            value: "tilawa-zipformer" as EngineId,
            label: t("quranCompanion.listener.recommendedSize", {
              size: engineDownloadMb("tilawa-zipformer"),
            }),
          },
          {
            value: "tilawa-fastconformer" as EngineId,
            label: t("quranCompanion.listener.alternateSize", {
              size: engineDownloadMb("tilawa-fastconformer"),
            }),
          },
        ]}
        value={value}
        onChange={onChange}
      />
      <ThemedText type="caption" themeColor="mutedForeground">
        {t("quranCompanion.listener.alternateCaption")}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two },
});
