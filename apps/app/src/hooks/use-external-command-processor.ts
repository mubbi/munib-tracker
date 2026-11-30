import { type Href, useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";

import { usePinLock } from "@/features/pin-lock";
import i18n from "@/i18n";
import { attempt } from "@/lib/attempt";
import { type ExternalCommand, handleExternalCommand } from "@/lib/external-commands";
import {
  isExternalCommandsSupported,
  nativeActivateWatchSession,
  nativeDrainCommands,
  nativeEnqueueCommand,
  subscribeNativeCommands,
} from "@/lib/external-commands/native-bridge";
import { coalesceMarkCurrentCommands } from "@/lib/external-commands/queue";
import { toInAppPath } from "@/lib/in-app-path";
import { isTV } from "@/lib/platform/is-tv";
import { captureAppException } from "@/lib/sentry";
import { useToast } from "@/providers/toast-provider";
import { trackerStore } from "@/stores/tracker-store";

function resultMessage(result: Awaited<ReturnType<typeof handleExternalCommand>>): string | null {
  if (result === "deferred") return null;
  if (result.ok) {
    if (result.alreadyCompleted) {
      return i18n.t("externalCommands.alreadyDone");
    }
    return i18n.t("externalCommands.marked");
  }
  switch (result.reason) {
    case "excused":
      return i18n.t("externalCommands.excused");
    case "already_done":
      return i18n.t("externalCommands.allDone");
    case "locked":
      return i18n.t("externalCommands.locked");
    case "not_started":
      return i18n.t("widgets.watch.notYet");
    default:
      return i18n.t("externalCommands.failed");
  }
}

/** `unknown` / unset (start-up, tests) count as foreground; the PIN gate still applies. */
const isForeground = (state: AppStateStatus | string | null | undefined) =>
  state !== "background" && state !== "inactive";

/**
 * MOB-SEC-15: with App Lock on, a mark from the Apple Watch / Wear OS is never
 * applied — the watch can't ask for the phone PIN. The phone's native side drops
 * them too; this covers older native builds and items queued before the update.
 */
export function isRefusedWhileAppLocked(command: ExternalCommand): boolean {
  return command.type !== "open-route" && (command.source === "watch" || command.source === "wear");
}

/**
 * Should the drain hold the native queue? Only with App Lock on (enabled with a
 * stored PIN): while the PIN gate is up, or while the app isn't in the foreground
 * (the PIN re-locks on the next foreground, so a background drain would apply a
 * mark nobody has unlocked for). Held commands stay in the durable native queue
 * — nothing is lost if the app is killed — and are applied after unlock, judged
 * as of their `enqueuedAt`. Also holds until the PIN state has loaded (it isn't
 * known yet whether App Lock is on; draining then used to park the batch in
 * memory). App Lock off: drains as before.
 */
export function shouldHoldExternalCommands(input: {
  pinReady: boolean;
  appLockOn: boolean;
  pinGateUp: boolean;
  foreground: boolean;
}): boolean {
  if (!input.pinReady) return true;
  return input.appLockOn && (input.pinGateUp || !input.foreground);
}

/** Drains Siri/watch/assistant command queue; respects pin lock deferral. */
export function useExternalCommandProcessor(): void {
  const router = useRouter();
  const {
    deferActionsUntilPinUnlock,
    isReady: pinReady,
    isPinEnabled,
    hasStoredPin,
  } = usePinLock();
  const toast = useToast();
  const pendingRef = useRef<ExternalCommand[]>([]);
  const processingRef = useRef(false);
  const appLockOn = pinReady === true && isPinEnabled === true && hasStoredPin === true;
  const [foreground, setForeground] = useState(() => isForeground(AppState.currentState));
  /** Bumped on every return to the foreground, so the drain effect runs after the lock decision. */
  const [foregrounds, setForegrounds] = useState(0);
  const holdQueue = shouldHoldExternalCommands({
    pinReady: pinReady === true,
    appLockOn,
    pinGateUp: deferActionsUntilPinUnlock,
    foreground,
  });
  const holdRef = useRef(holdQueue);
  useLayoutEffect(() => {
    holdRef.current = holdQueue;
  }, [holdQueue]);

  const processOne = useCallback(
    async (command: ExternalCommand) => {
      if (appLockOn && isRefusedWhileAppLocked(command)) return;
      if (command.type === "open-route") {
        // Queued natively (widgets / Siri / Wear): only follow in-app paths.
        const href = toInAppPath(command.href);
        if (href) router.push(href as Href);
        return;
      }

      // Status before the mark, so the confirmation toast can offer Undo (P5-07).
      // A cold start from a widget / quick action has not loaded the tracker
      // yet: load it first (the command handler would anyway), or the Undo is
      // skipped in its main use case (B-21). Not while the PIN lock defers.
      let tracker = trackerStore.getState();
      if (!tracker.isReady && !deferActionsUntilPinUnlock) {
        await tracker.load();
        tracker = trackerStore.getState();
      }
      const before = tracker.isReady ? tracker.prayerStatus : null;
      const result = await handleExternalCommand(command, {
        defer: deferActionsUntilPinUnlock,
      });
      if (result === "deferred") {
        // With App Lock on, put it back in the durable native queue (its
        // `enqueuedAt` is kept) so a kill before unlock can't lose it; the drain
        // holds until unlock, so this can't loop.
        if (appLockOn && isExternalCommandsSupported()) await nativeEnqueueCommand(command);
        else pendingRef.current.push(command);
        return;
      }
      // `previous` / `date` come from the handler: a mark can land on yesterday
      // (last night's Isha after midnight), whose status `before` doesn't hold.
      const previous =
        result.ok && !result.alreadyCompleted && result.prayerId
          ? (result.previous ?? (before ? (before[result.prayerId] ?? "pending") : undefined))
          : undefined;
      if (result.ok && previous !== undefined) {
        const markedDate = result.date;
        // Only statuses with no Qaza debt attached restore cleanly; a Missed /
        // Qaza mark keeps the plain confirmation.
        if (previous === "pending" || previous === "delayed") {
          const prayerId = result.prayerId;
          let undone = false;
          toast.show(
            i18n.t("externalCommands.markedAsPrayed", { salah: i18n.t(`prayers.${prayerId}`) }),
            {
              type: "success",
              action: {
                label: i18n.t("uiFeedback.undo"),
                onPress: () => {
                  if (undone) return;
                  undone = true;
                  const store = trackerStore.getState();
                  void (markedDate
                    ? store.setPrayerStatusOnDate(markedDate, prayerId, previous)
                    : store.setPrayerStatus(prayerId, previous));
                },
              },
            },
          );
          return;
        }
      }
      const message = resultMessage(result);
      if (message) {
        if (result.ok) toast.success(message);
        else toast.info(message);
      }
    },
    [appLockOn, deferActionsUntilPinUnlock, router, toast],
  );

  const drain = useCallback(async () => {
    // MOB-SEC-15 backstop: leave everything in the native queue until unlock.
    if (holdRef.current || processingRef.current) return;
    processingRef.current = true;
    // `attempt()` instead of try/catch/finally (same order: per-command report,
    // outer report, then the reset) keeps this hook compilable.
    const drained = await attempt(async () => {
      const nativeCommands = await nativeDrainCommands();
      const batch = coalesceMarkCurrentCommands([...pendingRef.current, ...nativeCommands]);
      pendingRef.current = [];
      for (const command of batch) {
        // The batch has left the queue: one failing command must not drop the rest.
        const handled = await attempt(() => processOne(command));
        if (!handled.ok) {
          captureAppException(handled.error, { tags: { external_command: command.type } });
          toast.info(i18n.t("externalCommands.failed"));
        }
      }
    });
    // Native queue unreadable — callers fire-and-forget, so report instead of rejecting.
    if (!drained.ok) captureAppException(drained.error, { tags: { external_command: "drain" } });
    processingRef.current = false;
  }, [processOne, toast]);

  useEffect(() => {
    if (Platform.OS === "web" || isTV()) return;
    void nativeActivateWatchSession();
    const unsub = subscribeNativeCommands(() => {
      void drain();
    });
    // State, not a direct drain: the PIN provider decides to lock in the same
    // AppState event, and both updates land in one render, so the drain effect
    // below sees the lock (a direct drain here could beat it).
    const sub = AppState.addEventListener("change", (state) => {
      setForeground(isForeground(state));
      if (state === "active") setForegrounds((n) => n + 1);
    });
    return () => {
      unsub();
      sub.remove();
    };
  }, [drain]);

  // On mount, on every foreground, when the hold lifts (PIN entered) and when the
  // PIN-lock deferral changes (`drain` changes with it, replaying deferred items).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `foregrounds` is a trigger, not a read.
  useEffect(() => {
    if (Platform.OS === "web" || isTV() || holdQueue) return;
    void drain();
  }, [drain, holdQueue, foregrounds]);
}
