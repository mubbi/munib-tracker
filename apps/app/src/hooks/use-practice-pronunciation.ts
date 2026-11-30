import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { attempt } from "@/lib/attempt";
import { isTV } from "@/lib/platform/is-tv";
import { alignPracticeWords } from "@/lib/quran-companion/align-words";
import { toStudyVerdicts } from "@/lib/quran-pronunciation/assess";
import { isPronunciationCheckPlatformAvailable } from "@/lib/quran-pronunciation/availability";
import { engineWordTexts, expectedAyah } from "@/lib/quran-pronunciation/ayah-tokens";
import { PINNED_CALIBRATION } from "@/lib/quran-pronunciation/calibration";
import { assessTake } from "@/lib/quran-pronunciation/live";
import type { PronunciationModel } from "@/lib/quran-pronunciation/pipeline";
import { MAX_TAKE_MS, MIN_TAKE_MS } from "@/lib/quran-pronunciation/session";
import type {
  AssessmentMode,
  NoFitReason,
  StudyWordVerdict,
} from "@/lib/quran-pronunciation/types";
import type { FastConformerRunner } from "@/lib/speech/fastconformer-runner";
import { pronunciationCalibrationStore } from "@/stores/pronunciation-calibration-store";
import { useListenerState } from "@/stores/quran-listener-store";

/**
 * NF-3.24 pronunciation pass inside Qur'an practice (D77). A practice take is one
 * ayah, so the same audio the recitation engine follows is also kept (memory
 * only, ≤ {@link MAX_TAKE_MS}) and, once the take ends, run once through the
 * shared FastConformer session and the calibrated pronunciation assessment — the
 * exact pipeline of the "Check pronunciation" screen (`live.ts` `assessTake`).
 *
 * Only when the installed practice listener IS the pinned FastConformer build
 * (its session is shared through `lib/speech/session-cache`, so nothing extra is
 * downloaded or loaded twice). Zipformer listeners get no pass — the result card
 * links to the full check instead, which offers the download. The states are
 * shown on the result card only: never stored, synced or fed to coaching, and the
 * audio is dropped as soon as the model has run.
 */

const SAMPLE_RATE = 16_000;
const MAX_SAMPLES = (MAX_TAKE_MS / 1000) * SAMPLE_RATE;

export type PracticePronunciation =
  | { status: "checking" }
  | {
      status: "ok";
      mode: AssessmentMode;
      verdicts: StudyWordVerdict[];
      partial: boolean;
      mostlyUnclear: boolean;
    }
  | { status: "no-fit"; reason: NoFitReason };

export type PracticePronunciationTarget = { arabic: string; words: string[] };

type Opened = { model: PronunciationModel; runner: FastConformerRunner };

// Module-level loaders: an `import()` inside the hook stops the React Compiler.
const loadPronunciationPipeline = () => import("@/lib/quran-pronunciation/pipeline");

/** Loads the model + runner on first use, like the check screen: ORT stays out of the route graph. */
async function openPracticeModel(): Promise<Opened> {
  const [{ modelFromAssets }, { openFastConformerRunner, isFastConformerManifest }, store] =
    await Promise.all([
      loadPronunciationPipeline(),
      import("@/lib/speech/fastconformer"),
      import("@/stores/quran-listener-store"),
    ]);
  const { manifest, assets } = await store.loadInstalledModel();
  if (!isFastConformerManifest(manifest)) throw new Error("not fastconformer");
  const model = modelFromAssets(assets, manifest.version);
  const runner = await openFastConformerRunner(assets);
  return { model, runner };
}

export type PracticePronunciationPass = {
  /** The installed listener can run the pass on this platform. */
  available: boolean;
  results: Record<number, PracticePronunciation>;
  beginTake(): void;
  feed(pcm: Float32Array): void;
  /** End of the take on `ayah`: assess it in the background. */
  finishTake(ayah: number, target: PracticePronunciationTarget | undefined): void;
  /** Drop the take (left the screen) or an ayah's result (recite again). */
  cancelTake(): void;
  clear(ayah: number): void;
};

export function usePracticePronunciation(surah: number): PracticePronunciationPass {
  const listener = useListenerState();
  const available =
    !isTV() &&
    isPronunciationCheckPlatformAvailable() &&
    listener.status === "ready" &&
    listener.manifest?.engine === "tilawa-fastconformer";

  const [results, setResults] = useState<Record<number, PracticePronunciation>>({});
  const bufferRef = useRef<{ chunks: Float32Array[]; samples: number } | null>(null);
  const openedRef = useRef<Promise<Opened> | null>(null);
  const tokenRef = useRef<Record<number, number>>({});
  const aliveRef = useRef(true);

  const open = useCallback(() => {
    const existing = openedRef.current;
    if (existing) return existing;
    const opened = openPracticeModel();
    openedRef.current = opened;
    opened.catch(() => {
      openedRef.current = null;
    });
    return opened;
  }, []);

  const setResult = useCallback((ayah: number, value: PracticePronunciation | null) => {
    if (!aliveRef.current) return;
    setResults((prev) => {
      const next = { ...prev };
      if (value) next[ayah] = value;
      else delete next[ayah];
      return next;
    });
  }, []);

  const beginTake = useCallback(() => {
    bufferRef.current = available ? { chunks: [], samples: 0 } : null;
  }, [available]);

  const feed = useCallback((pcm: Float32Array) => {
    const buffer = bufferRef.current;
    if (!buffer || buffer.samples >= MAX_SAMPLES) return;
    const room = MAX_SAMPLES - buffer.samples;
    const part = pcm.length > room ? pcm.slice(0, room) : pcm.slice();
    buffer.chunks.push(part);
    buffer.samples += part.length;
  }, []);

  const cancelTake = useCallback(() => {
    bufferRef.current = null;
  }, []);

  const clear = useCallback(
    (ayah: number) => {
      tokenRef.current[ayah] = (tokenRef.current[ayah] ?? 0) + 1;
      setResult(ayah, null);
    },
    [setResult],
  );

  const finishTake = useCallback(
    (ayah: number, target: PracticePronunciationTarget | undefined) => {
      const buffer = bufferRef.current;
      bufferRef.current = null;
      const token = (tokenRef.current[ayah] ?? 0) + 1;
      tokenRef.current[ayah] = token;
      if (!buffer || !target || (buffer.samples / SAMPLE_RATE) * 1000 < MIN_TAKE_MS) {
        setResult(ayah, null);
        return;
      }
      setResult(ayah, { status: "checking" });
      void (async () => {
        const result = await attempt(async () => {
          const take = new Float32Array(buffer.samples);
          let at = 0;
          for (const chunk of buffer.chunks) {
            take.set(chunk, at);
            at += chunk.length;
          }
          buffer.chunks = [];
          const [{ model, runner }, { voicedFrames }] = await Promise.all([
            open(),
            loadPronunciationPipeline(),
          ]);
          const matrix = await runner.run(take);
          const expected = expectedAyah(surah, ayah, model.corpus);
          if (tokenRef.current[ayah] !== token) return;
          if (!expected) {
            setResult(ayah, null);
            return;
          }
          const outcome = assessTake({
            matrix,
            voiced: voicedFrames(take),
            expected,
            pieces: model.pieces,
            thresholds: PINNED_CALIBRATION.thresholds,
            mode: PINNED_CALIBRATION.mode,
            offset: pronunciationCalibrationStore.getState().calibration?.offset ?? 0,
          });
          if (outcome.kind === "no-fit") {
            setResult(ayah, { status: "no-fit", reason: outcome.reason });
            return;
          }
          const { studyToEngine } = alignPracticeWords(
            target.arabic,
            target.words,
            engineWordTexts(expected),
          );
          setResult(ayah, {
            status: "ok",
            mode: outcome.mode,
            verdicts: toStudyVerdicts(
              outcome,
              studyToEngine,
              outcome.partial ? outcome.reached : undefined,
            ),
            partial: outcome.partial,
            mostlyUnclear: outcome.mostlyUnclear,
          });
        });
        // Best effort: the practice result stands on its own.
        if (!result.ok && tokenRef.current[ayah] === token) setResult(ayah, null);
      })();
    },
    [open, setResult, surah],
  );

  // Leaving the screen: drop any take and release this holder's session lease.
  useEffect(
    () => () => {
      aliveRef.current = false;
      bufferRef.current = null;
      const opened = openedRef.current;
      openedRef.current = null;
      void opened?.then((o) => o.runner.release()).catch(() => {});
    },
    [],
  );

  return useMemo(
    () => ({ available, results, beginTake, feed, finishTake, cancelTake, clear }),
    [available, beginTake, cancelTake, clear, feed, finishTake, results],
  );
}
