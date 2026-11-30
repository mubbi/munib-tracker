import { useIsFocused } from "expo-router";
import { SymbolView } from "expo-symbols";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  type AccessibilityActionEvent,
  AccessibilityInfo,
  Platform,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { TasbeehFace } from "@/components/tasbeeh/faces/tasbeeh-face";
import { NightSurface } from "@/components/tasbeeh/night-surface";
import { PartyPopper } from "@/components/tasbeeh/party-popper";
import { TasbeehDesignNote } from "@/components/tasbeeh/tasbeeh-design-note";
import { TasbeehStyleSheet } from "@/components/tasbeeh/tasbeeh-style-sheet";
import { useTasbeehFeedback } from "@/components/tasbeeh/use-tasbeeh-feedback";
import { VoiceListeningPanel } from "@/components/tasbeeh/voice/voice-listening-panel";
import { VoiceTasbeehSheet } from "@/components/tasbeeh/voice/voice-tasbeeh-sheet";
import { ThemedText } from "@/components/themed-text";
import { PressableScale } from "@/components/ui/pressable-scale";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { BorderWidth, Breakpoints, Radius, Spacing, withAlpha } from "@/constants/theme";
import { tvDp } from "@/constants/tv-density";
import { TvLayout } from "@/constants/tv-layout";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { NO_VOICE, useVoiceTasbeeh, type VoiceTasbeeh } from "@/hooks/use-voice-tasbeeh";
import { isWebInteractiveTarget, useWebScreenKeyHandler } from "@/hooks/use-web-key-handler";
import { triggerHaptic } from "@/lib/haptics";
import { tTv } from "@/lib/i18n/t-tv";
import { useHingePosture } from "@/lib/platform/hinge";
import { isTV } from "@/lib/platform/is-tv";
import { getDesign } from "@/lib/tasbeeh/designs";
import { countEventForAppearance } from "@/lib/tasbeeh/feedback";
import { useTasbeehAppearance } from "@/lib/tasbeeh/use-tasbeeh-appearance";
import type { SessionCountingMode } from "@/lib/tasbeeh-voice/mode";
import { effectiveAnnouncements, type VoiceStopReason } from "@/lib/tasbeeh-voice/session";
import { VOICE_RESUME_DELAY_MS } from "@/lib/tasbeeh-voice/steps";
import { sameVoiceZikr, type VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { usePreferences } from "@/stores/preferences-store";

export type TasbeehMode = { label: string; target: number };

export const TASBEEH_MODES: TasbeehMode[] = [
  { label: "33", target: 33 },
  { label: "99", target: 99 },
  { label: "100", target: 100 },
  { label: "∞", target: 0 },
];

const RING_SIZE = 272;
/** TV: landscape stage beside the controls — sized so the whole card fits 540dp. */
const RING_SIZE_TV = 288;
const TAP_PADDING = 48;
const TAP_PADDING_TV = 32;
/** After a face gesture counts, ignore the stage tap it may also produce (web click). */
const GESTURE_TAP_GUARD_MS = 350;
/** While listening, the spotter ignores audio for this long after a screen-reader announcement. */
const ANNOUNCE_MUTE_MS = 1800;

type TasbeehCounterProps = {
  count: number;
  target: number;
  onIncrement: () => void;
  onDecrement: () => void;
  onReset: () => void;
  modes?: TasbeehMode[];
  onSelectMode?: (target: number) => void;
  onCustom?: () => void;
  /**
   * Desktop web: Space / Enter count while no field or control has focus.
   * Screens pass `false` while one of their own modals is open.
   */
  keyboardShortcuts?: boolean;
  /**
   * Hands-free counting (NF-3.20, D49): the zikr this counter is for (catalog
   * zikr, durood or custom tasbeeh) — used automatically, no picker.
   * Null/absent → no voice toggle (unless `voiceChoosable`).
   */
  voiceZikr?: VoiceZikr | null;
  /** Free counter: the user picks any zikr (or "Something else") in the hands-free sheet. */
  voiceChoosable?: boolean;
  /**
   * Step-by-step counters (after-Salah sequence, D69): when a step reaches its
   * target the microphone closes, and when the next zikr arrives it reopens by
   * itself — by its taught pattern, or by pauses if that is how the last step
   * counted; a template run reaching an untaught zikr offers teaching (D50).
   */
  voiceContinuous?: boolean;
  /**
   * Step flows (after-Salah sequence) own their own "all done" card with one
   * Start again — suppress the counter's banner + button.
   */
  hideCompletion?: boolean;
};

type PendingConfirm = "reset" | "startAgain";

/**
 * The tasbeeh counter shell (NF-3.19): everything that is not visual — mode
 * bar, controls, confirm dialogs, completion, the target limit, web Space /
 * Enter, TV focus, tabletop pad, accessibility, and haptic + sound dispatch.
 * The look comes from the chosen face (`faces/*`); Ring is the default (D10).
 * Every count — tap, Select, keyboard, screen-reader action or a face gesture —
 * goes through one `countOnce()` path (NF-3.20 voice counting will too).
 */
export function TasbeehCounter(props: TasbeehCounterProps) {
  // Hands-free counting (NF-3.20) only mounts the microphone / model plumbing on
  // counters that can listen; every other counter renders without it (and TV
  // never has a microphone path).
  const voiceWanted = (props.voiceZikr != null || props.voiceChoosable === true) && !isTV();
  return voiceWanted ? <VoiceTasbeehCounter {...props} /> : <CounterView {...props} />;
}

function VoiceTasbeehCounter(props: TasbeehCounterProps) {
  const {
    count,
    target,
    voiceZikr = null,
    voiceChoosable = false,
    voiceContinuous = false,
  } = props;
  const [chosenZikr, setChosenZikr] = useState<VoiceZikr | null>(null);
  // Screens rebuild the zikr object every render: keep one per identity
  // (state updated during render, so this very render already uses it).
  const incoming = voiceZikr ?? (voiceChoosable ? chosenZikr : null);
  const [activeZikr, setActiveZikr] = useState(incoming);
  if (!sameVoiceZikr(activeZikr, incoming)) setActiveZikr(incoming);
  const countOnceRef = useRef<() => void>(() => {});
  const atLimit = target > 0 && count >= target;
  // Continuous counters: how the step that just reached its target was counting.
  const resumeModeRef = useRef<SessionCountingMode | null>(null);
  const lastModeRef = useRef<SessionCountingMode | null>(null);
  // Stable events (always the latest props / refs): a ref read inside callbacks
  // handed to a hook during render made the compiler skip this component.
  const onVoiceCount = useStableEvent(() => countOnceRef.current());
  const onAutoStop = useStableEvent((reason: VoiceStopReason) => {
    resumeModeRef.current = voiceContinuous && reason === "target" ? lastModeRef.current : null;
  });
  const voice = useVoiceTasbeeh({ zikr: activeZikr, atLimit, onVoiceCount, onAutoStop });
  const countingMode = voice.countingMode;
  useLayoutEffect(() => {
    if (countingMode) lastModeRef.current = countingMode;
  }, [countingMode]);
  const voiceRef = useRef(voice);
  useLayoutEffect(() => {
    voiceRef.current = voice;
  });
  const [sheetRequest, setSheetRequest] = useState(0);

  // No microphone behind another screen (a pushed detail page keeps this one mounted).
  const focused = useIsFocused();
  const busy = voice.listening || voice.preparing;
  useEffect(() => {
    if (!focused && busy) {
      resumeModeRef.current = null;
      voiceRef.current.stop("left");
    }
  }, [focused, busy]);

  // The next step arrived: reopen the microphone after a short pause.
  const teaching = voice.teach.status !== "idle";
  useEffect(() => {
    const mode = resumeModeRef.current;
    if (!mode || !voiceContinuous || !focused || atLimit || !activeZikr || busy || teaching) {
      return;
    }
    const timer = setTimeout(() => {
      resumeModeRef.current = null;
      const live = voiceRef.current;
      if (live.taught) void live.start();
      else if (mode === "pause") void live.start({ skipTeaching: true });
      else setSheetRequest((n) => n + 1);
    }, VOICE_RESUME_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activeZikr, atLimit, busy, focused, teaching, voiceContinuous]);

  return (
    <CounterView
      {...props}
      voice={voice}
      activeZikr={activeZikr}
      onChooseZikr={setChosenZikr}
      countOnceRef={countOnceRef}
      voiceSheetRequest={sheetRequest}
    />
  );
}

type CounterViewProps = TasbeehCounterProps & {
  voice?: VoiceTasbeeh;
  activeZikr?: VoiceZikr | null;
  onChooseZikr?: (zikr: VoiceZikr) => void;
  /** Filled with the shell's countOnce() so a recognised phrase counts like a tap. */
  countOnceRef?: { current: () => void };
  /** Bumps when the hands-free sheet should open by itself (continuous counters). */
  voiceSheetRequest?: number;
};

function CounterView({
  count,
  target,
  onIncrement,
  onDecrement,
  onReset,
  modes = TASBEEH_MODES,
  onSelectMode,
  onCustom,
  keyboardShortcuts = true,
  voiceZikr = null,
  voiceChoosable = false,
  voice = NO_VOICE,
  activeZikr = null,
  onChooseZikr,
  countOnceRef,
  voiceSheetRequest = 0,
  hideCompletion = false,
}: CounterViewProps) {
  const { colors, tokens } = useThemeTokens();
  const { t } = useTranslation();
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const tv = isTV();
  const reduceMotion = useReducedMotion();
  const appearance = useTasbeehAppearance();
  const design = getDesign(appearance.design);
  // Focus / Night fills the screen while this route is focused (phones, tablets,
  // web). TV keeps it inside its landscape card, beside the controls.
  const screenFocused = useIsFocused();
  const night = design.id === "minimal" && !tv && screenFocused;
  // Foldables (iPhone Duo, Android foldables) in tabletop posture: the count stays
  // readable on the upper half and a full-width tap pad fills the lower half. The
  // hinge drives this interaction only — layout still follows window size.
  const tabletop = useHingePosture() === "halfOpen" && !tv;
  // TV: the stage is the one big Select target (preferred focus). A landscape
  // layout puts modes / undo / reset in a side column so the card fits the
  // 540dp viewport and Reset is never the next thing below the counter.
  const ringSize = tv ? tvDp(RING_SIZE_TV) : RING_SIZE;
  const tapSize = ringSize + (tv ? tvDp(TAP_PADDING_TV) : TAP_PADDING);
  const tapHitSlop = (tapSize - ringSize) / 2;
  const displayCount = target > 0 ? Math.min(count, target) : count;
  const atLimit = target > 0 && count >= target;
  const complete = atLimit;
  const remaining = target > 0 ? Math.max(target - displayCount, 0) : 0;
  const prevComplete = useRef(complete);
  const [celebrationKey, setCelebrationKey] = useState(0);
  const celebrationColors = useMemo(
    () => [
      colors.accent,
      tokens.status.success.color,
      tokens.status.warning.color,
      colors.foreground,
    ],
    [colors.accent, colors.foreground, tokens.status.success.color, tokens.status.warning.color],
  );

  // Feedback: one table for every design (lib/tasbeeh/feedback.ts).
  // Counter sounds are muted while hands-free listening (the mic would hear
  // them); haptics stay on.
  const voiceListeningRef = useRef(false);
  const { dispatch } = useTasbeehFeedback(voiceListeningRef);

  // Hands-free counting (NF-3.20): recognised phrases go through countOnce() too.
  const { tasbeehAnnouncements } = usePreferences();
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const voiceOffered = voice.platformAvailable && (voiceZikr != null || voiceChoosable);
  // Screen-reader speech must not be counted: the spotter ignores audio meanwhile.
  const muteVoiceRef = useRef<((durationMs: number) => void) | null>(null);
  // Refs read by feedback / announcements / voice callbacks, synced after commit
  // (writing them during render made the compiler skip this component).
  const muteFor = voice.listening ? voice.muteFor : null;
  useLayoutEffect(() => {
    voiceListeningRef.current = voice.listening;
    muteVoiceRef.current = muteFor;
  }, [voice.listening, muteFor]);
  const announce = useCallback((message: string) => {
    muteVoiceRef.current?.(ANNOUNCE_MUTE_MS);
    AccessibilityInfo.announceForAccessibility?.(message);
  }, []);
  useEffect(() => {
    if (voiceSheetRequest > 0) setVoiceSheetOpen(true);
  }, [voiceSheetRequest]);
  const handleVoicePress = async () => {
    if (voice.listening || voice.preparing) {
      voice.stop("user");
      return;
    }
    // Choosing a zikr, or one not taught yet (D50: the sheet offers teaching
    // first), or teaching in progress → the sheet. A taught zikr starts at once.
    if (!activeZikr || !voice.taught || voice.teach.status !== "idle") {
      setVoiceSheetOpen(true);
      return;
    }
    const result = await voice.start();
    if (result !== "started") setVoiceSheetOpen(true);
  };

  useEffect(() => {
    if (complete && !prevComplete.current) {
      dispatch("complete");
      if (design.celebrates) setCelebrationKey((key) => key + 1);
      if (tasbeehAnnouncements !== "off") announce(t("tasbeehUi.targetReached"));
    }
    prevComplete.current = complete;
  }, [complete, dispatch, design.celebrates, t, tasbeehAnnouncements, announce]);

  // The single counting path (tap, Select, Space / Enter, a11y action, face gesture, voice).
  const gestureActive = useRef(false);
  const tapGuardUntil = useRef(0);
  const countOnce = () => {
    if (atLimit) {
      dispatch("limit");
      return;
    }
    const next = displayCount + 1;
    // The count that reaches the target gets the completion cue alone (from the
    // effect above): one success haptic, the "strand settles" sound — not
    // swallowed by the click-gap rule — and one "target reached" announcement.
    if (target <= 0 || next < target) {
      // Spacer beads, misbaha laps, finished rounds and Focus / Night milestones.
      const event = countEventForAppearance(appearance, next, target);
      dispatch(event);
      const frequency = effectiveAnnouncements(
        tasbeehAnnouncements ?? "milestones",
        voice.listening,
      );
      if (event !== "bead" && frequency !== "off") {
        announce(t("tasbeehDesigns.a11y.milestone", { number: next }));
      } else if (frequency === "every") {
        announce(t("tasbeehVoice.a11y.count", { number: next }));
      }
    }
    onIncrement();
  };
  useLayoutEffect(() => {
    if (countOnceRef) countOnceRef.current = countOnce;
  });
  // A count or undo by hand while listening corrects the voice count: several
  // of them offer "Re-teach for better accuracy?" (taught-pattern sessions).
  const noteManual = () => {
    if (voice.listening) voice.noteCorrection();
  };
  const handleTap = () => {
    if (gestureActive.current || Date.now() < tapGuardUntil.current) return;
    noteManual();
    countOnce();
  };
  const handleFaceCount = () => {
    tapGuardUntil.current = Date.now() + GESTURE_TAP_GUARD_MS;
    noteManual();
    countOnce();
  };
  // A face's reverse swipe: the Undo button's path (never below 0), with the
  // light undo haptic and the bead click (muted while hands-free listening).
  const handleFaceUndo = () => {
    tapGuardUntil.current = Date.now() + GESTURE_TAP_GUARD_MS;
    if (displayCount <= 0) return;
    noteManual();
    dispatch("undo");
    onDecrement();
  };
  const handleGestureActive = (active: boolean) => {
    gestureActive.current = active;
    if (!active) tapGuardUntil.current = Math.max(tapGuardUntil.current, Date.now() + 120);
  };
  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    const action = event.nativeEvent.actionName;
    if (action === "increment" || action === "activate") {
      noteManual();
      countOnce();
    }
  };

  // Desktop web: Space / Enter count. A focused button / chip keeps its own
  // Space / Enter (so nothing fires twice); held keys don't auto-repeat counts.
  const { width: windowWidth } = useWindowDimensions();
  const keyboardHint = Platform.OS === "web" && !tv && windowWidth >= Breakpoints.tablet;
  useWebScreenKeyHandler(
    (event) => {
      if (event.key !== " " && event.key !== "Enter") return undefined;
      if (isWebInteractiveTarget(event.target)) return undefined;
      if (!event.repeat) {
        noteManual();
        countOnce();
      }
      return true;
    },
    !tv && keyboardShortcuts && pending === null && !styleOpen,
  );

  const confirmCopy = useMemo(() => {
    switch (pending) {
      case "reset":
        return {
          title: t("tasbeehUi.confirmResetTitle"),
          message: t("tasbeehUi.confirmResetMessage", { count: displayCount }),
          confirmLabel: t("common.reset"),
          destructive: true,
        };
      case "startAgain":
        return {
          title: t("tasbeehUi.confirmStartAgainTitle"),
          message: t("tasbeehUi.confirmStartAgainMessage"),
          confirmLabel: t("tasbeehUi.startAgain"),
          destructive: true,
        };
      default:
        return null;
    }
  }, [pending, displayCount, t]);

  const executePending = () => {
    if (pending === "reset" || pending === "startAgain") {
      triggerHaptic("medium");
      onReset();
    }
  };

  const modeBar = onSelectMode ? (
    <TargetModeBar
      modes={modes}
      target={target}
      count={displayCount}
      onSelectMode={onSelectMode}
      onCustom={onCustom}
    />
  ) : null;

  const ring = design.id === "ring";
  let hint: string;
  if (ring) {
    hint = keyboardHint
      ? t("tasbeehUi.tapToCountKeyboard")
      : tTv(t, "tasbeehUi.tapToCount", "tasbeehUi.tapToCountTv");
  } else if (keyboardHint) {
    hint = t("tasbeehDesigns.hint.keyboard");
  } else if (tv) {
    hint = t("tasbeehUi.tapToCountTv");
  } else {
    hint =
      design.id === "misbaha"
        ? t("tasbeehDesigns.hint.misbahaUndo")
        : design.id === "pebbles"
          ? t("tasbeehDesigns.hint.pebbles")
          : t("tasbeehDesigns.hint.tap");
  }

  const status = complete ? (
    hideCompletion ? null : (
      <CompletionBanner onStartAgain={() => setPending("startAgain")} />
    )
  ) : (
    <View style={[styles.hintRow, tv && styles.hintRowTv]}>
      {target > 0 ? (
        <View style={[styles.remainingPill, { backgroundColor: tokens.accentSoft }]}>
          <ThemedText type="smallBold" style={{ color: colors.accentText }}>
            {t("tasbeehUi.remaining", { count: remaining })}
          </ThemedText>
        </View>
      ) : null}
      <ThemedText
        type="caption"
        themeColor="mutedForeground"
        style={[styles.hintText, tv && styles.hintTextTv]}
      >
        {hint}
      </ThemedText>
    </View>
  );

  const controls = (
    <ControlBar
      count={displayCount}
      onDecrement={() => {
        // One miscount is cheap to redo — undo is instant, with a light haptic.
        triggerHaptic("light");
        noteManual();
        onDecrement();
      }}
      onReset={() => setPending("reset")}
      onStyle={() => setStyleOpen(true)}
      voice={
        voiceOffered
          ? { active: voice.listening || voice.preparing, onPress: () => void handleVoicePress() }
          : undefined
      }
    />
  );

  const voicePanel =
    voiceOffered && activeZikr ? (
      <VoiceListeningPanel
        zikr={activeZikr}
        countingMode={voice.countingMode}
        listening={voice.listening}
        preparing={voice.preparing}
        level={voice.level}
        stuck={voice.stuck}
        flashKey={voice.flashKey}
        stopReason={voice.session.stopReason}
        showFocusTip={design.id !== "minimal"}
        suggestReteach={voice.suggestReteach}
        onReteach={() => {
          // Teaching shows in the hands-free sheet; counting resumes after it.
          setVoiceSheetOpen(true);
          void voice.startTeaching();
        }}
        onDismissReteach={voice.dismissReteach}
      />
    ) : null;

  const fullWidth = design.id === "minimal";
  let stageStyle: StyleProp<ViewStyle>;
  if (ring) stageStyle = { width: ringSize, height: ringSize, borderRadius: ringSize / 2 };
  else if (fullWidth) stageStyle = { alignSelf: "stretch", borderRadius: Radius.lg };
  else stageStyle = { width: ringSize, borderRadius: Radius.lg };

  // The accessible counter every stage exposes (also the Focus / Night surface).
  const stageA11y = {
    accessibilityRole: "button" as const,
    accessibilityLabel: t("tasbeehUi.counterLabel"),
    accessibilityValue: {
      now: displayCount,
      min: 0,
      max: target > 0 ? target : undefined,
      text:
        target > 0
          ? `${displayCount} ${t("tasbeehUi.ofTarget", { target })}`
          : String(displayCount),
    },
    accessibilityActions: [{ name: "increment", label: t("tasbeehUi.countOne") }],
    onAccessibilityAction: handleAccessibilityAction,
  };

  const overlays = (
    <>
      {/* Sibling of the animated counter tree so Fabric + Reanimated cannot
          zero-out Modal hit-testing after the completion celebration. */}
      <ConfirmDialog
        visible={pending !== null}
        title={confirmCopy?.title ?? ""}
        message={confirmCopy?.message}
        confirmLabel={confirmCopy?.confirmLabel}
        destructive={confirmCopy?.destructive}
        onConfirm={executePending}
        onClose={() => setPending(null)}
      />
      <TasbeehStyleSheet visible={styleOpen} onClose={() => setStyleOpen(false)} />
      {voiceOffered ? (
        <VoiceTasbeehSheet
          visible={voiceSheetOpen}
          onClose={() => setVoiceSheetOpen(false)}
          voice={voice}
          choosable={voiceChoosable && voiceZikr == null}
          zikr={activeZikr}
          onChooseZikr={(zikr) => onChooseZikr?.(zikr)}
        />
      ) : null}
    </>
  );

  if (night) {
    // Focus / Night takes the whole screen (NF-3.19): true black, the numerals,
    // and everything but the dim control strip counts a tap. The target picker
    // stays on the regular page (switch style or go back to change it).
    return (
      <NightSurface
        onTap={handleTap}
        arabic={activeZikr?.entry?.arabic}
        targetLabel={target > 0 ? t("tasbeehUi.ofTarget", { target }) : null}
        stageA11y={{ ...stageA11y, accessibilityHint: hint }}
        face={(size) => (
          <TasbeehFace
            count={displayCount}
            target={target}
            complete={complete}
            size={size}
            tv={tv}
            reduceMotion={reduceMotion}
            appearance={appearance}
            onCount={handleFaceCount}
            onUndo={handleFaceUndo}
          />
        )}
        footer={
          <>
            {status}
            {voicePanel}
            {controls}
          </>
        }
      >
        {overlays}
      </NightSurface>
    );
  }

  return (
    <Fragment>
      <View style={[styles.root, tv && styles.rootTv]}>
        {tv ? null : modeBar}

        <View
          style={[
            styles.counterStage,
            ring && { minHeight: tapSize },
            tv && { width: tapSize },
            fullWidth && styles.counterStageFull,
          ]}
        >
          {design.celebrates ? (
            <PartyPopper burstKey={celebrationKey} colors={celebrationColors} />
          ) : null}
          <PressableScale
            haptic={false}
            onPress={handleTap}
            scaleTo={ring ? 0.96 : 0.99}
            hitSlop={ring ? tapHitSlop : undefined}
            {...stageA11y}
            accessibilityHint={ring ? undefined : hint}
            {...(tv ? { hasTVPreferredFocus: true } : {})}
            style={[styles.tapZone, stageStyle]}
          >
            <TasbeehFace
              count={displayCount}
              target={target}
              complete={complete}
              size={ringSize}
              tv={tv}
              reduceMotion={reduceMotion}
              appearance={appearance}
              onCount={handleFaceCount}
              onUndo={handleFaceUndo}
              onGestureActive={handleGestureActive}
              tabletop={tabletop}
            />
          </PressableScale>
        </View>

        {tv ? (
          <View style={styles.tvSide}>
            {modeBar}
            {status}
            {controls}
          </View>
        ) : (
          <>
            {status}
            {voicePanel}
            {controls}
            <TasbeehDesignNote design={design.id} />
            {tabletop ? (
              <PressableScale
                haptic={false}
                onPress={handleTap}
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityLabel={t("tasbeehUi.countOne")}
                style={[
                  styles.tabletopPad,
                  {
                    backgroundColor: tokens.accentSoft,
                    borderColor: withAlpha(colors.accent, tokens.isDark ? 0.45 : 0.28),
                  },
                ]}
              >
                {/* A pad, not the circle: "Tap the circle to count" would mislead here. */}
                <ThemedText type="subtitle" style={{ color: colors.accentText }}>
                  {t("common.count")}
                </ThemedText>
              </PressableScale>
            ) : null}
          </>
        )}
      </View>

      {overlays}
    </Fragment>
  );
}

const CUSTOM_SEGMENT = "custom";

/**
 * Target presets (33 / 99 / 100 / ∞) plus an optional Custom segment, on the
 * shared `SegmentedControl`. Custom re-opens its picker when pressed again.
 */
function TargetModeBar({
  modes,
  target,
  count,
  onSelectMode,
  onCustom,
}: {
  modes: TasbeehMode[];
  target: number;
  count: number;
  onSelectMode: (target: number) => void;
  onCustom?: () => void;
}) {
  const { t } = useTranslation();
  const isCustom = onCustom != null && target > 0 && !modes.some((mode) => mode.target === target);
  const options = modes.map((mode) => ({
    id: String(mode.target),
    label: mode.label,
    accessibilityLabel: t("tasbeehUi.modeLabel", {
      mode: mode.target > 0 ? mode.label : t("tasbeehUi.unlimited"),
      count,
    }),
  }));
  if (onCustom) {
    const label = isCustom ? String(target) : t("tasbeehUi.custom");
    options.push({
      id: CUSTOM_SEGMENT,
      label,
      accessibilityLabel: t("tasbeehUi.modeLabel", { mode: label, count }),
    });
  }
  return (
    <SegmentedControl
      tabs
      allowReselect
      options={options}
      value={isCustom ? CUSTOM_SEGMENT : String(target)}
      onChange={(id) => {
        if (id === CUSTOM_SEGMENT) onCustom?.();
        else onSelectMode(Number(id));
      }}
    />
  );
}

function CompletionBanner({ onStartAgain }: { onStartAgain: () => void }) {
  const { colors, tokens } = useThemeTokens();
  const { t } = useTranslation();

  return (
    <View style={styles.completionBlock}>
      <View style={[styles.successBanner, { backgroundColor: tokens.status.success.soft }]}>
        <SymbolView
          name={{ ios: "sparkles", android: "auto_awesome", web: "auto_awesome" }}
          size={18}
          tintColor={tokens.status.success.color}
        />
        <ThemedText type="smallBold" style={{ color: tokens.status.success.onSoft, flex: 1 }}>
          {t("tasbeehUi.targetReached")}
        </ThemedText>
      </View>
      <PressableScale
        haptic="light"
        onPress={onStartAgain}
        style={[
          styles.startAgain,
          isTV() && styles.startAgainTv,
          { backgroundColor: colors.muted, borderColor: tokens.hairline },
        ]}
      >
        <SymbolView
          name={{ ios: "arrow.counterclockwise", android: "restart_alt", web: "restart_alt" }}
          size={16}
          tintColor={colors.foreground}
        />
        <ThemedText type="smallBold">{t("tasbeehUi.startAgain")}</ThemedText>
      </PressableScale>
    </View>
  );
}

const PALETTE_ICON = { ios: "paintpalette.fill", android: "palette", web: "palette" } as const;

function ControlBar({
  count,
  onDecrement,
  onReset,
  onStyle,
  voice,
}: {
  count: number;
  onDecrement: () => void;
  onReset: () => void;
  /** Opens the "Counter style" sheet (NF-3.19). */
  onStyle?: () => void;
  /** Hands-free toggle (NF-3.20); never offered on TV (no microphone path). */
  voice?: { active: boolean; onPress: () => void };
}) {
  const { colors, tokens } = useThemeTokens();
  const { t } = useTranslation();

  if (isTV()) {
    // TV: separate pills stacked vertically — Undo first, Reset last with a
    // gap — so a stray D-pad move off the counter never lands next to Reset.
    // Both still go through the confirm dialog.
    const pill = [
      styles.controlPillTv,
      { backgroundColor: colors.muted, borderColor: tokens.hairline },
    ];
    return (
      <View style={styles.controlColumnTv}>
        <ControlButton
          icon={{ ios: "minus", android: "remove", web: "remove" }}
          label={t("tasbeehUi.undo")}
          onPress={onDecrement}
          disabled={count <= 0}
          style={pill}
        />
        {onStyle ? (
          <ControlButton
            icon={PALETTE_ICON}
            label={t("tasbeehDesigns.styleButton")}
            onPress={onStyle}
            style={pill}
          />
        ) : null}
        <ControlButton
          icon={{ ios: "arrow.counterclockwise", android: "restart_alt", web: "restart_alt" }}
          label={t("common.reset")}
          onPress={onReset}
          style={pill}
        />
      </View>
    );
  }

  return (
    <View
      style={[styles.controlBar, { backgroundColor: colors.muted, borderColor: tokens.hairline }]}
    >
      <ControlButton
        icon={{ ios: "minus", android: "remove", web: "remove" }}
        label={t("tasbeehUi.undo")}
        onPress={onDecrement}
        disabled={count <= 0}
      />
      <View style={[styles.controlDivider, { backgroundColor: tokens.hairline }]} />
      {onStyle ? (
        <>
          <ControlButton
            icon={PALETTE_ICON}
            label={t("tasbeehDesigns.styleButton")}
            onPress={onStyle}
          />
          <View style={[styles.controlDivider, { backgroundColor: tokens.hairline }]} />
        </>
      ) : null}
      {voice ? (
        <>
          <ControlButton
            icon={
              voice.active
                ? { ios: "mic.slash.fill", android: "mic_off", web: "mic_off" }
                : { ios: "mic.fill", android: "mic", web: "mic" }
            }
            label={voice.active ? t("tasbeehVoice.toggle.stop") : t("tasbeehVoice.toggle.start")}
            accessibilityLabel={
              voice.active ? t("tasbeehVoice.toggle.a11yStop") : t("tasbeehVoice.toggle.a11yStart")
            }
            selected={voice.active}
            onPress={voice.onPress}
          />
          <View style={[styles.controlDivider, { backgroundColor: tokens.hairline }]} />
        </>
      ) : null}
      <ControlButton
        icon={{ ios: "arrow.counterclockwise", android: "restart_alt", web: "restart_alt" }}
        label={t("common.reset")}
        onPress={onReset}
      />
    </View>
  );
}

function ControlButton({
  icon,
  label,
  accessibilityLabel,
  onPress,
  disabled = false,
  selected,
  style,
}: {
  icon: Parameters<typeof SymbolView>[0]["name"];
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  /** Toggle buttons (hands-free) report their on/off state. */
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useThemeTokens();

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.controlButton, style, disabled && styles.controlDisabled]}
    >
      <SymbolView
        name={icon}
        size={20}
        tintColor={disabled ? colors.mutedForeground : colors.foreground}
      />
      {/* Up to four actions share the bar: long translations shrink instead of wrapping
          (two lines broke words mid-way — "Hand / s-fr…"). */}
      <ThemedText
        type="smallBold"
        themeColor={disabled ? "mutedForeground" : "foreground"}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={styles.controlLabel}
      >
        {label}
      </ThemedText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tabletopPad: {
    alignSelf: "stretch",
    minHeight: 160,
    marginTop: Spacing.three,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
    alignItems: "center",
    justifyContent: "center",
  },
  root: {
    alignItems: "stretch",
    gap: Spacing.four,
    width: "100%",
  },
  rootTv: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.five,
  },
  tvSide: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.four,
    justifyContent: "center",
  },
  counterStage: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
  },
  counterStageFull: {
    alignSelf: "stretch",
    alignItems: "stretch",
  },
  tapZone: {
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  hintRow: {
    alignItems: "center",
    gap: Spacing.two,
  },
  remainingPill: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    borderRadius: Radius.pill,
    borderCurve: "continuous",
  },
  hintRowTv: {
    alignItems: "flex-start",
  },
  hintText: {
    textAlign: "center",
  },
  hintTextTv: {
    textAlign: "auto",
  },
  completionBlock: {
    alignItems: "center",
    gap: Spacing.two,
    width: "100%",
  },
  successBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.pill,
    borderCurve: "continuous",
    width: "100%",
    justifyContent: "center",
  },
  startAgain: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.pill,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  startAgainTv: {
    minHeight: TvLayout.minFocusTarget,
    paddingHorizontal: Spacing.four,
  },
  controlBar: {
    flexDirection: "row",
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
    overflow: "hidden",
  },
  controlButton: {
    flex: 1,
    // Icon above label: each label gets the full quarter-width of the bar.
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.half,
    minHeight: 48,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
  controlColumnTv: {
    gap: Spacing.four,
  },
  controlPillTv: {
    flex: 0,
    // Full-width TV pills keep the icon beside the label.
    flexDirection: "row",
    gap: Spacing.one,
    minHeight: TvLayout.minFocusTarget,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  controlLabel: {
    flexShrink: 1,
  },
  controlDisabled: {
    opacity: 0.45,
  },
  controlDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
  },
});
