import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  ListenerEngineChoice,
  shouldOfferListenerChoice,
} from "@/components/quran/listener-engine-choice";
import { ListenerStatusStrip } from "@/components/quran/listener-status-strip";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { IconWell } from "@/components/ui/icon-well";
import { engineDownloadMb } from "@/constants/recitation-models";
import { Spacing } from "@/constants/theme";
import { useIsOnline } from "@/hooks/use-is-online";
import { useListenerDownload } from "@/hooks/use-listener-download";
import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import type { EngineId } from "@/lib/quran-companion/types";
import { updateCompanionPrefs } from "@/lib/settings/companion-shortcuts";

/**
 * Shown in place of a practice session while the on-device listener is not
 * installed: practice hears the reciter, so without the model there is nothing
 * to practise — only playback. Offers the download in place, with the choice of
 * the recommended or alternate listener; once the model is ready the route
 * renders the session on its own.
 */
export function PracticeListenerGate({
  listener,
  engine,
  wifiOnly,
  onOpenReader,
  onBack,
}: {
  listener: ListenerState;
  engine: EngineId;
  wifiOnly: boolean;
  /** "Listen in the reader" — the fallback when this device can't run the listener. */
  onOpenReader: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const online = useIsOnline();
  const sizeMb = engineDownloadMb(engine);
  const download = useListenerDownload(engine, wifiOnly);

  if (listener.status === "unsupported") {
    return (
      <EmptyState
        icon={{ ios: "mic.slash", android: "mic_off", web: "mic_off" }}
        title={t("quranCompanion.gate.unsupportedTitle")}
        description={t("quranCompanion.gate.unsupportedBody")}
        actionLabel={t("quranCompanion.gate.openReader")}
        onAction={onOpenReader}
        secondaryActionLabel={t("common.goBack")}
        onSecondaryAction={onBack}
      />
    );
  }

  return (
    <View style={styles.root}>
      <Card>
        <View style={styles.header}>
          <IconWell icon={{ ios: "arrow.down.circle", android: "download", web: "download" }} />
          <View style={styles.flex}>
            <ThemedText type="subtitle" accessibilityRole="header">
              {t("quranCompanion.gate.title")}
            </ThemedText>
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("quranCompanion.gate.body", { size: sizeMb })}
            </ThemedText>
          </View>
        </View>
      </Card>
      <ListenerStatusStrip
        listener={listener}
        online={online}
        sizeMb={sizeMb}
        onDownload={() => void download.request()}
        onCancel={download.cancel}
      />
      {shouldOfferListenerChoice(listener) ? (
        <Card>
          <ListenerEngineChoice
            title={t("quranCompanion.listener.title")}
            value={engine}
            onChange={(next) => void updateCompanionPrefs({ engineChoice: next })}
          />
        </Card>
      ) : null}
      <ConfirmDialog
        visible={download.cellularConfirm}
        title={t("quranCompanion.listener.cellularTitle")}
        message={t("quranCompanion.listener.cellularBody", { size: sizeMb })}
        confirmLabel={t("quranCompanion.listener.useMobileData")}
        onConfirm={download.confirmCellular}
        onClose={download.dismissCellular}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.three },
  header: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.three },
  flex: { flex: 1, minWidth: 0, gap: Spacing.half },
});
