import type { ObligatoryPrayer } from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ScreenLayout } from "@/components/screen-layout";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContentState } from "@/components/ui/content-state";
import { Spacing } from "@/constants/theme";
import { usePinLock } from "@/features/pin-lock";
import { handleExternalCommand } from "@/lib/external-commands";
import { resolveMarkableObligatoryPrayer } from "@/lib/external-commands/resolve-markable-prayer";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { useToast } from "@/providers/toast-provider";
import { locationStore } from "@/stores/location-store";
import { trackerStore } from "@/stores/tracker-store";

/** What a confirm would mark, worked out when the screen opens. */
type Preview =
  | { kind: "loading" }
  | { kind: "ready"; prayerId: ObligatoryPrayer }
  | { kind: "excused" }
  | { kind: "allDone" };

const TRACKER_HREF = "/(tabs)/tracker" as const;

/**
 * `munib-tracker://mark-current`, `https://my.munibtracker.app/mark-current`
 * and the web route (MOB-SEC-5, owner decision "confirm from web links only").
 *
 * Anything that can open a URL — a web page, another app, a forwarded link —
 * lands here, so the screen never marks on open: it shows which Salah a confirm
 * would mark and marks only on the tap. Cancel marks nothing.
 *
 * The app's own trusted surfaces don't come through this URL: widgets, Siri /
 * App Intents, notification actions, Watch / Wear, and the Live Activity /
 * ongoing notification (with App Lock off) write the native command queue, and
 * the app-icon quick action enqueues directly (`use-app-quick-actions.ts`). With
 * App Lock on, the Live Activity and ongoing notification open this URL on
 * purpose, so the PIN comes first and then this one confirm tap.
 *
 * The mark itself runs the same `handleExternalCommand` as the queue (same
 * resolver, excused / already-done rules), here on every platform, web included.
 */
export default function MarkCurrentDeepLinkScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const toast = useToast();
  const { deferActionsUntilPinUnlock } = usePinLock();
  const [preview, setPreview] = useState<Preview>({ kind: "loading" });
  const [marking, setMarking] = useState(false);
  const markedRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      let tracker = trackerStore.getState();
      if (!tracker.isReady) {
        await tracker.load();
        tracker = trackerStore.getState();
      }
      const now = new Date();
      const next: Preview =
        tracker.date === getLocalDateString(now) && tracker.excusedReason != null
          ? { kind: "excused" }
          : toPreview(
              resolveMarkableObligatoryPrayer(
                locationStore.getState().location,
                now,
                tracker.prayerStatus,
              ),
            );
      if (alive) setPreview(next);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const leave = () => {
    if (router.canDismiss()) router.back();
    else router.replace(TRACKER_HREF);
  };

  const confirm = async () => {
    // One mark per visit, even on a double tap.
    if (markedRef.current) return;
    markedRef.current = true;
    setMarking(true);
    const before = trackerStore.getState().prayerStatus;
    const result = await handleExternalCommand(
      { type: "mark-current-obligatory", source: "deeplink" },
      { defer: deferActionsUntilPinUnlock },
    );
    if (result === "deferred") {
      // The PIN gate is up; nothing was marked — let the user confirm again.
      markedRef.current = false;
      setMarking(false);
      return;
    }
    if (result.ok && !result.alreadyCompleted && result.prayerId) {
      const prayerId = result.prayerId;
      const markedDate = result.date;
      const previous = result.previous ?? before[prayerId] ?? "pending";
      const salah = t(`prayers.${prayerId}`);
      if (previous === "pending" || previous === "delayed") {
        let undone = false;
        toast.show(t("externalCommands.markedAsPrayed", { salah }), {
          type: "success",
          action: {
            label: t("uiFeedback.undo"),
            onPress: () => {
              if (undone) return;
              undone = true;
              const store = trackerStore.getState();
              void (markedDate
                ? store.setPrayerStatusOnDate(markedDate, prayerId, previous)
                : store.setPrayerStatus(prayerId, previous));
            },
          },
        });
      } else {
        toast.success(t("externalCommands.marked"));
      }
    } else if (result.ok) {
      toast.info(t("externalCommands.alreadyDone"));
    } else if (result.reason === "excused") {
      toast.info(t("externalCommands.excused"));
    } else if (result.reason === "already_done") {
      toast.info(t("externalCommands.allDone"));
    } else {
      toast.info(t("externalCommands.failed"));
    }
    router.replace(TRACKER_HREF);
  };

  const salah = preview.kind === "ready" ? t(`prayers.${preview.prayerId}`) : "";

  return (
    <ScreenLayout title={t("externalCommands.intents.markCurrent")} onBack={leave}>
      {preview.kind === "loading" ? (
        <ContentState
          status="loading"
          skeleton="card"
          loadingLabel={t("externalCommands.markConfirm.checking")}
        />
      ) : (
        <Card style={styles.card}>
          {preview.kind === "ready" ? (
            <>
              <ThemedText type="subtitle">
                {t("externalCommands.markConfirm.title", { salah })}
              </ThemedText>
              <ThemedText type="small" themeColor="mutedForeground">
                {t("externalCommands.markConfirm.body")}
              </ThemedText>
              <View style={styles.actions}>
                <Button
                  label={t("externalCommands.markConfirm.confirm", { salah })}
                  accessibilityHint={t("externalCommands.markConfirm.confirmHint", { salah })}
                  loading={marking}
                  disabled={marking}
                  onPress={() => void confirm()}
                />
                <Button
                  label={t("common.cancel")}
                  accessibilityHint={t("externalCommands.markConfirm.cancelHint")}
                  variant="secondary"
                  disabled={marking}
                  onPress={leave}
                />
              </View>
            </>
          ) : (
            <>
              <ThemedText type="small">
                {preview.kind === "excused"
                  ? t("externalCommands.excused")
                  : t("externalCommands.allDone")}
              </ThemedText>
              <Button
                label={t("externalCommands.intents.openTracker")}
                variant="secondary"
                onPress={() => router.replace(TRACKER_HREF)}
              />
            </>
          )}
        </Card>
      )}
    </ScreenLayout>
  );
}

function toPreview(prayerId: ObligatoryPrayer | null): Preview {
  return prayerId ? { kind: "ready", prayerId } : { kind: "allDone" };
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  actions: { gap: Spacing.two },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/mark-current");
