import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";

import { attempt } from "@/lib/attempt";
import { setTaggedKeepAwake } from "@/lib/audio-keep-awake";
import { isTV } from "@/lib/platform/is-tv";
import { alignPracticeWords } from "@/lib/quran-companion/align-words";
import { useRecitationCapture } from "@/lib/quran-companion/audio/capture";
import type { MicPermission } from "@/lib/quran-companion/audio/types";
import { reportPracticeError, toPracticeErrorCode } from "@/lib/quran-companion/error-codes";
import type { PracticeErrorCode } from "@/lib/quran-companion/types";
import { assessAyahDetailed, toStudyVerdicts } from "@/lib/quran-pronunciation/assess";
import { isPronunciationCheckAvailable } from "@/lib/quran-pronunciation/availability";
import { engineWordTexts, expectedAyah } from "@/lib/quran-pronunciation/ayah-tokens";
import {
  offsetFromCalibrationRead,
  PINNED_CALIBRATION,
} from "@/lib/quran-pronunciation/calibration";
import {
  assessTake,
  type LiveProgress,
  liveProgress,
  shouldAutoFinish,
} from "@/lib/quran-pronunciation/live";
import type { PronunciationRecorder, TakeRun } from "@/lib/quran-pronunciation/pipeline";
import {
  type CheckEvent,
  type CheckState,
  INITIAL_CHECK,
  isBusy,
  MIN_TAKE_MS,
  reduceCheck,
} from "@/lib/quran-pronunciation/session";
import type { ExpectedAyah, StudyWordVerdict } from "@/lib/quran-pronunciation/types";
import { FASTCONFORMER_ENGINE } from "@/lib/speech/fastconformer";
import { voiceModelStatus } from "@/lib/tasbeeh-voice/model-status";
import { AudioContext } from "@/providers/audio-player-context";
import {
  pronunciationCalibrationStore,
  useEnsurePronunciationCalibrationLoaded,
} from "@/stores/pronunciation-calibration-store";
import { quranListenerStore, useListenerState } from "@/stores/quran-listener-store";

const KEEP_AWAKE_TAG = "quran-pronunciation";
/** Module-level loader: an `import()` inside the hook stops the React Compiler. */
const loadPronunciationPipeline = () => import("@/lib/quran-pronunciation/pipeline");

function releaseKeepAwake(): void {
  void setTaggedKeepAwake(KEEP_AWAKE_TAG, false);
}

export type CheckStartResult =
  | "started"
  | "needs-model"
  | "needs-permission"
  | "denied"
  | "unavailable"
  | "error";

export type CheckTarget = {
  surah: number;
  ayah: number;
  /** Bundled ayah text (as shown). */
  arabic: string;
  /** Study words of the row on screen. */
  words: string[];
};

export type CalibrationResult = "saved" | "not-enough" | "no-fit" | "error";

/** What the screen shows while the person is still reading (D77). */
export type LiveView = {
  /** States of the study words already finished. */
  verdicts: StudyWordVerdict[];
  /** Study word the reciter is on (== words.length once every word is read). */
  cursor: number;
  /** Study words finished. */
  done: number;
  /** Recitation is heard but none of this ayah's words yet (another ayah, or not from its start). */
  lost: boolean;
};

/** Voiced 80 ms frames with no word of the ayah found before "can't find this ayah" shows (~3 s). */
export const LOST_AFTER_VOICED_FRAMES = 38;

type TakeJob = {
  target: CheckTarget;
  calibrate: boolean;
  expected: ExpectedAyah | null;
  studyToEngine: number[][];
};

/** Study-row view of one live progress result (pure; exported for tests). */
export function toLiveView(
  progress: LiveProgress,
  studyToEngine: readonly (readonly number[])[],
  voicedFrames: number,
): LiveView {
  const verdicts = toStudyVerdicts({ words: progress.words }, studyToEngine, progress.done);
  const finished = new Set(verdicts.map((v) => v.index));
  let cursor = studyToEngine.findIndex((engine) => engine.includes(progress.done));
  if (cursor < 0 || finished.has(cursor)) {
    cursor = studyToEngine.findIndex((_, i) => !finished.has(i));
    if (cursor < 0) cursor = studyToEngine.length;
  }
  return {
    verdicts,
    cursor,
    done: verdicts.length,
    lost: progress.reached === 0 && voicedFrames >= LOST_AFTER_VOICED_FRAMES,
  };
}

function countVoiced(voiced: Uint8Array): number {
  let n = 0;
  for (const v of voiced) n += v;
  return n;
}

export type PronunciationCheck = {
  available: boolean;
  state: CheckState;
  /** Live word states while listening (kept through the final pass). Null when idle. */
  live: LiveView | null;
  level: number;
  modelStatus: ReturnType<typeof voiceModelStatus>;
  permission: MicPermission | null;
  requestPermission: () => Promise<MicPermission>;
  /** Start a take of `target` (or a calibration read when `calibrate`). */
  start: (target: CheckTarget, options?: { calibrate?: boolean }) => Promise<CheckStartResult>;
  /** Finish the take and assess it. */
  stop: () => Promise<void>;
  /** Drop the take / result. */
  reset: () => void;
  /** Outcome of the last calibration read (null until one finishes). */
  calibration: CalibrationResult | null;
};

/**
 * One on-device pronunciation check at a time (NF-3.24). Owns the microphone
 * while listening (one owner, `lib/speech/mic-owner.ts`), pauses the app's audio
 * player, keeps the screen awake, and turns the take into per-word states with
 * the pinned FastConformer model — nothing leaves the device and nothing but word
 * states is kept. The model session is opened on the first take and released
 * when the screen unmounts.
 */
export function usePronunciationCheck(): PronunciationCheck {
  const capture = useRecitationCapture();
  const listenerState = useListenerState();
  const audio = useContext(AudioContext);
  useEnsurePronunciationCalibrationLoaded();

  const available = isPronunciationCheckAvailable(capture.available) && !isTV();
  const modelStatus = voiceModelStatus(listenerState);

  const [state, setState] = useState<CheckState>(INITIAL_CHECK);
  const stateRef = useRef(state);
  const send = useCallback((event: CheckEvent) => {
    stateRef.current = reduceCheck(stateRef.current, event);
    setState(stateRef.current);
  }, []);
  const [level, setLevel] = useState(0);
  const [permission, setPermission] = useState<MicPermission | null>(null);
  const [calibration, setCalibration] = useState<CalibrationResult | null>(null);
  const [live, setLive] = useState<LiveView | null>(null);
  const recorderRef = useRef<PronunciationRecorder | null>(null);
  const targetRef = useRef<TakeJob | null>(null);
  const stopRef = useRef<(capped?: boolean, auto?: boolean) => Promise<void>>(async () => {});

  // Make sure the shared listener store knows what is installed.
  useEffect(() => {
    if (!available) return;
    const s = quranListenerStore.getState();
    if (!s.isReady) void s.load(s.listener.engine ?? FASTCONFORMER_ENGINE);
  }, [available]);

  useEffect(() => {
    if (!available) return;
    void capture.getPermission().then(setPermission);
  }, [available, capture]);

  const requestPermission = useCallback(async () => {
    let next = await capture.getPermission();
    if (next !== "granted") next = await capture.requestPermission();
    setPermission(next);
    return next;
  }, [capture]);

  const fail = useCallback(
    (error: unknown, fallback: PracticeErrorCode, phase: string) => {
      const code = toPracticeErrorCode(error, fallback);
      reportPracticeError(error, code, phase);
      send({ type: "failed", code });
      setLevel(0);
      releaseKeepAwake();
    },
    [send],
  );

  /** One live model run: move the cursor, mark finished words, end the take after a final pause. */
  const onLiveRun = useCallback((run: TakeRun, job: TakeJob) => {
    const recorder = recorderRef.current;
    if (targetRef.current !== job || stateRef.current.status !== "listening") return;
    if (!recorder || !job.expected) return;
    const offset = pronunciationCalibrationStore.getState().calibration?.offset ?? 0;
    const progress = liveProgress({
      matrix: run.matrix,
      voiced: run.voiced,
      expected: job.expected,
      pieces: recorder.model.pieces,
      thresholds: PINNED_CALIBRATION.thresholds,
      mode: PINNED_CALIBRATION.mode,
      offset: job.calibrate ? 0 : offset,
    });
    setLive(toLiveView(progress, job.studyToEngine, countVoiced(run.voiced)));
    if (shouldAutoFinish(progress, job.expected.words.length, run.voiced)) {
      void stopRef.current(false, true);
    }
  }, []);

  const start = useCallback(
    async (target: CheckTarget, options: { calibrate?: boolean } = {}) => {
      if (!available) return "unavailable" as const;
      if (isBusy(stateRef.current)) return "started" as const;
      if (voiceModelStatus(quranListenerStore.getState().listener) !== "ready") {
        return "needs-model" as const;
      }
      const current = await capture.getPermission();
      setPermission(current);
      if (current === "undetermined") return "needs-permission" as const;
      if (current !== "granted") return "denied" as const;

      const job: TakeJob = {
        target,
        calibrate: !!options.calibrate,
        expected: null,
        studyToEngine: [],
      };
      targetRef.current = job;
      if (options.calibrate) setCalibration(null);
      setLive(null);
      send({ type: "prepare" });
      // Recitation through the speaker would be heard as the take: pause the player.
      if (audio?.isPlaying) audio.toggle();
      void setTaggedKeepAwake(KEEP_AWAKE_TAG, true);
      const result = await attempt(async (): Promise<"error" | "started"> => {
        if (!recorderRef.current) {
          // Loaded on first use: the runner and its ORT loader stay out of the route's startup graph.
          const { openPronunciationRecorder } = await loadPronunciationPipeline();
          recorderRef.current = await openPronunciationRecorder();
        }
        if (stateRef.current.status !== "preparing") return "error" as const;
        const recorder = recorderRef.current;
        job.expected = expectedAyah(target.surah, target.ayah, recorder.model.corpus);
        job.studyToEngine = job.expected
          ? alignPracticeWords(target.arabic, target.words, engineWordTexts(job.expected))
              .studyToEngine
          : [];
        setLive({ verdicts: [], cursor: 0, done: 0, lost: false });
        await recorder.startTake(capture, {
          onLevel: setLevel,
          onInterrupted: () => void stopRef.current(),
          onCap: () => void stopRef.current(true),
          onLive: (run) => onLiveRun(run, job),
        });
        send({ type: "listening", at: Date.now() });
        return "started" as const;
      });
      if (result.ok) return result.value;
      fail(result.error, "engine-init-failed", "pronunciation-start");
      return toPracticeErrorCode(result.error) === "mic-denied"
        ? ("denied" as const)
        : ("error" as const);
    },
    [audio, available, capture, fail, onLiveRun, send],
  );

  const stop = useCallback(
    async (capped = false, auto = false) => {
      if (stateRef.current.status === "preparing") {
        send({ type: "stop" });
        setLive(null);
        await recorderRef.current?.cancelTake();
        return;
      }
      if (stateRef.current.status !== "listening") return;
      send({ type: "stop", capped, auto });
      setLevel(0);
      releaseKeepAwake();
      const recorder = recorderRef.current;
      const job = targetRef.current;
      if (!recorder || !job) return;
      const result = await attempt(async () => {
        const run = await recorder.finishTake(MIN_TAKE_MS);
        if (targetRef.current !== job) return;
        if (!run) {
          send({ type: "no-fit", reason: "too-short" });
          return;
        }
        const expected =
          job.expected ?? expectedAyah(job.target.surah, job.target.ayah, recorder.model.corpus);
        if (!expected) {
          send({ type: "no-fit", reason: "no-text" });
          return;
        }
        const offset = pronunciationCalibrationStore.getState().calibration?.offset ?? 0;
        const input = {
          matrix: run.matrix,
          voiced: run.voiced,
          expected,
          pieces: recorder.model.pieces,
          thresholds: PINNED_CALIBRATION.thresholds,
          mode: PINNED_CALIBRATION.mode,
          offset: job.calibrate ? 0 : offset,
        };
        const studyToEngine = job.studyToEngine.length
          ? job.studyToEngine
          : alignPracticeWords(job.target.arabic, job.target.words, engineWordTexts(expected))
              .studyToEngine;

        if (job.calibrate) {
          // A calibration read is the whole ayah, judged with the plain gates.
          const detail = assessAyahDetailed(input);
          if (detail.assessment.status === "no-fit") {
            setCalibration("no-fit");
            send({ type: "no-fit", reason: detail.assessment.reason });
            return;
          }
          const outcome = offsetFromCalibrationRead(
            // Only scores of known, required words calibrate; a score with no
            // engine word can't be shown to be required, so it is left out.
            detail.scores.filter((_, i) => {
              const word = detail.engineWords[i];
              return word !== undefined && !expected.words[word]?.optional;
            }),
          );
          if (outcome.ok) {
            await pronunciationCalibrationStore.getState().setOffset(outcome.offset);
            setCalibration("saved");
          } else setCalibration("not-enough");
          send({ type: "assessed", verdicts: toStudyVerdicts(detail.assessment, studyToEngine) });
          return;
        }

        const outcome = assessTake(input);
        if (outcome.kind === "no-fit") {
          send({ type: "no-fit", reason: outcome.reason });
          return;
        }
        const verdicts: StudyWordVerdict[] = toStudyVerdicts(
          outcome,
          studyToEngine,
          outcome.partial ? outcome.reached : undefined,
        );
        send({
          type: "assessed",
          verdicts,
          partial: outcome.partial,
          mostlyUnclear: outcome.mostlyUnclear,
        });
      });
      if (result.ok) return;
      if (job.calibrate) setCalibration("error");
      fail(result.error, "engine-runtime", "pronunciation-assess");
    },
    [fail, send],
  );
  // Latest `stop` for the auto-stop / recorder callbacks, synced after commit.
  useLayoutEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  const reset = useCallback(() => {
    if (isBusy(stateRef.current)) void recorderRef.current?.cancelTake();
    targetRef.current = null;
    send({ type: "reset" });
    setLevel(0);
    setLive(null);
  }, [send]);

  // No background microphone (privacy, store review): drop the take.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active" && isBusy(stateRef.current)) {
        void recorderRef.current?.cancelTake();
        send({ type: "failed", code: "interrupted" });
        setLevel(0);
        setLive(null);
      }
    });
    return () => sub.remove();
  }, [send]);

  // Leaving the screen: stop the mic and release the model.
  useEffect(
    () => () => {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      void recorder?.dispose();
      releaseKeepAwake();
    },
    [],
  );

  return useMemo(
    () => ({
      available,
      state,
      live,
      level,
      modelStatus,
      permission,
      requestPermission,
      start,
      stop: () => stop(false),
      reset,
      calibration,
    }),
    [
      available,
      state,
      live,
      level,
      modelStatus,
      permission,
      requestPermission,
      start,
      stop,
      reset,
      calibration,
    ],
  );
}
