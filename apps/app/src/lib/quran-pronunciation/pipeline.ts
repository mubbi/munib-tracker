import { enterRecordMode, restorePlaybackMode } from "@/lib/quran-companion/audio/audio-mode";
import type { RecitationCapture } from "@/lib/quran-companion/audio/types";
import { PracticeError, toPracticeErrorCode } from "@/lib/quran-companion/error-codes";
import type { LoadedModelAssets } from "@/lib/quran-companion/model/types";
import { isFastConformerManifest, openFastConformerRunner } from "@/lib/speech/fastconformer";
import {
  type CtcLogprobs,
  FASTCONFORMER_FRAME_MS,
  type FastConformerRunner,
} from "@/lib/speech/fastconformer-runner";
import { claimMicrophone, type MicRelease, releaseMicrophone } from "@/lib/speech/mic-owner";
import { loadInstalledModel } from "@/stores/quran-listener-store";

import {
  buildPieceIndex,
  corpusIndex,
  type PieceIndex,
  type QuranCorpusRow,
  type VocabJson,
} from "./ayah-tokens";
import { MAX_TAKE_MS } from "./session";

/**
 * On-device recorder + model runs for pronunciation checks (NF-3.24, D3, D77):
 *
 *   RecitationCapture (16 kHz, memory only) → take buffer (≤ 40 s)
 *     ├─ live: every LIVE_TRIGGER_MS of new audio, one run over the take so far
 *     └─ end:  one run over the whole take (or the last live run, when it already
 *              covered every sample) → CTC logprobs + voiced frames
 *
 * The FastConformer export is an offline (whole-utterance) CTC model, so "live"
 * follows `@tilawa/core`'s own FastConformer tracker (`RecitationTracker.feed`,
 * 0.4.0): re-transcribe the growing utterance whenever enough new audio has
 * arrived (`TRACKING_TRIGGER_SECONDS` = 0.5 s), with at most one run in flight —
 * on a slow device the live view updates less often, it never queues work up.
 * Runs go through the shared, serialised session lease (`lib/speech/session-cache.ts`).
 *
 * The runner is opened once per screen and released by `dispose()`. Audio never
 * leaves the device and is never written to disk; the take is dropped as soon
 * as the model has run (the caller keeps nothing but word states). Throws
 * `PracticeError`s with stable codes only.
 */

const SAMPLE_RATE = 16_000;
const MAX_SAMPLES = (MAX_TAKE_MS / 1000) * SAMPLE_RATE;
/** New audio between two live runs (Tilawa 0.4.0 `TRACKING_TRIGGER_SECONDS`). */
export const LIVE_TRIGGER_MS = 500;
const LIVE_TRIGGER_SAMPLES = (LIVE_TRIGGER_MS / 1000) * SAMPLE_RATE;
/** Samples per model frame (80 ms): voiced flags line up with CTC frames. */
const FRAME_SAMPLES = (FASTCONFORMER_FRAME_MS / 1000) * SAMPLE_RATE;
/** Frame RMS below this is silence (Tilawa 0.4.0 `SILENCE_RMS_THRESHOLD`). */
export const SILENCE_RMS = 0.005;

export type PronunciationModel = {
  pieces: PieceIndex;
  corpus: ReadonlyMap<string, string>;
  version: string;
};

/** One model run over (a prefix of) the take. */
export type TakeRun = {
  matrix: CtcLogprobs;
  /** Per 80 ms frame of the audio run: 1 = above the silence floor. */
  voiced: Uint8Array;
  /** Audio covered by this run (ms). */
  durationMs: number;
};

export type TakeCallbacks = {
  onLevel?: (level: number) => void;
  /** A call, Siri, another app or another in-app listener took the microphone. */
  onInterrupted?: () => void;
  /** The take reached {@link MAX_TAKE_MS}. */
  onCap?: () => void;
  /** A live run over the take so far finished (best effort; failures are dropped). */
  onLive?: (run: TakeRun) => void;
};

export type PronunciationRecorder = {
  readonly model: PronunciationModel;
  /** Claim the mic and start a take. */
  startTake(capture: RecitationCapture, callbacks?: TakeCallbacks): Promise<void>;
  /** Stop the take and run the model over all of it. `null` when the take was too short. */
  finishTake(minMs: number): Promise<TakeRun | null>;
  /** Stop the take and drop it. */
  cancelTake(): Promise<void>;
  /** Release the model session (screen closed). */
  dispose(): Promise<void>;
};

function levelOf(pcm: Float32Array): number {
  let sum = 0;
  for (const x of pcm) sum += x * x;
  const db = 10 * Math.log10(sum / Math.max(1, pcm.length) + 1e-12);
  return Math.max(0, Math.min(1, (db + 60) / 50));
}

/** Voiced flag per 80 ms frame of `take` (frame RMS against {@link SILENCE_RMS}). */
export function voicedFrames(take: Float32Array): Uint8Array {
  const frames = Math.ceil(take.length / FRAME_SAMPLES);
  const out = new Uint8Array(frames);
  for (let f = 0; f < frames; f++) {
    const from = f * FRAME_SAMPLES;
    const to = Math.min(take.length, from + FRAME_SAMPLES);
    let sum = 0;
    for (const x of take.subarray(from, to)) sum += x * x;
    out[f] = Math.sqrt(sum / Math.max(1, to - from)) >= SILENCE_RMS ? 1 : 0;
  }
  return out;
}

export function modelFromAssets(assets: LoadedModelAssets, version: string): PronunciationModel {
  const vocab = assets.json["vocab.json"] as VocabJson | undefined;
  const meta = assets.json["export_metadata.json"] as { blank_id?: number } | undefined;
  const quran = assets.json["quran.json"] as QuranCorpusRow[] | undefined;
  if (!vocab || !Array.isArray(quran)) throw new PracticeError("model-missing");
  return {
    pieces: buildPieceIndex(vocab, meta?.blank_id ?? 1024),
    corpus: corpusIndex(quran),
    version,
  };
}

export async function openPronunciationRecorder(): Promise<PronunciationRecorder> {
  const { manifest, assets } = await loadInstalledModel();
  // Pronunciation needs FastConformer's CTC output (Zipformer is phoneme-level).
  if (!isFastConformerManifest(manifest)) throw new PracticeError("model-missing");
  const model = modelFromAssets(assets, manifest.version);
  let runner: FastConformerRunner | null = await openFastConformerRunner(assets);
  let capture: RecitationCapture | null = null;
  let chunks: Float32Array[] = [];
  let samples = 0;
  let recording = false;
  /** Bumped per take, so a late live run never reports into the next take. */
  let takeId = 0;
  let live: Promise<void> | null = null;
  let liveFrom = 0;
  let lastRun: { take: number; samples: number; run: TakeRun } | null = null;
  /** This take's mic-owner preemption handler (stable for the take). */
  let onPreempted: MicRelease = cancelTake;

  /** The take so far as one buffer (later chunks append to it; earlier ones are freed). */
  const joinTake = (): Float32Array => {
    const [only] = chunks;
    if (chunks.length === 1 && only) return only;
    const take = new Float32Array(samples);
    let at = 0;
    for (const chunk of chunks) {
      take.set(chunk, at);
      at += chunk.length;
    }
    chunks = [take];
    return take;
  };

  const runOver = async (audio: Float32Array): Promise<TakeRun> => {
    if (!runner) throw new PracticeError("engine-init-failed");
    const matrix = await runner.run(audio);
    return {
      matrix,
      voiced: voicedFrames(audio),
      durationMs: Math.round((audio.length / SAMPLE_RATE) * 1000),
    };
  };

  const stopCapture = async () => {
    if (!recording) return;
    recording = false;
    releaseMicrophone(onPreempted);
    try {
      await capture?.stop();
    } catch {
      // already stopped
    }
    try {
      await restorePlaybackMode();
    } catch {
      // best effort
    }
  };

  async function cancelTake() {
    takeId += 1;
    await stopCapture();
    chunks = [];
    samples = 0;
    lastRun = null;
  }

  return {
    model,
    async startTake(nextCapture, callbacks = {}) {
      if (!runner) throw new PracticeError("engine-init-failed");
      await cancelTake();
      const take = takeId;
      // Another feature claimed the mic: stop capture (keep the take) and let the
      // screen finish it, exactly like a call interrupting.
      onPreempted = async () => {
        if (!recording) return;
        await stopCapture();
        callbacks.onInterrupted?.();
      };
      await claimMicrophone("pronunciation", onPreempted);
      capture = nextCapture;
      chunks = [];
      samples = 0;
      liveFrom = 0;
      recording = true;

      const maybeRunLive = () => {
        if (!callbacks.onLive || live || samples - liveFrom < LIVE_TRIGGER_SAMPLES) return;
        liveFrom = samples;
        const audio = joinTake();
        const covered = audio.length;
        live = runOver(audio)
          .then((run) => {
            if (take !== takeId) return;
            lastRun = { take, samples: covered, run };
            if (recording) callbacks.onLive?.(run);
          })
          .catch(() => {
            // Live runs are best effort; the final run reports real failures.
          })
          .finally(() => {
            live = null;
          });
      };

      try {
        await enterRecordMode();
        await nextCapture.start(
          (pcm) => {
            if (!recording) return;
            if (samples >= MAX_SAMPLES) return;
            const room = MAX_SAMPLES - samples;
            const part = pcm.length > room ? pcm.slice(0, room) : pcm.slice();
            chunks.push(part);
            samples += part.length;
            callbacks.onLevel?.(levelOf(pcm));
            maybeRunLive();
            if (samples >= MAX_SAMPLES) callbacks.onCap?.();
          },
          (status) => {
            if (status.interrupted) callbacks.onInterrupted?.();
          },
        );
      } catch (error) {
        await cancelTake();
        throw error instanceof PracticeError
          ? error
          : new PracticeError(toPracticeErrorCode(error, "capture-failed"));
      }
    },
    async finishTake(minMs) {
      await stopCapture();
      const take = takeId;
      // Let a live run in flight land first: when it already covered the whole
      // take (e.g. the take ended on its own after a pause) it is the answer.
      if (live) await live;
      if (take !== takeId) return null;
      const audio = joinTake();
      const previous =
        lastRun && lastRun.take === take && lastRun.samples === audio.length ? lastRun.run : null;
      chunks = [];
      samples = 0;
      lastRun = null;
      if ((audio.length / SAMPLE_RATE) * 1000 < minMs) return null;
      if (previous) return previous;
      try {
        return await runOver(audio);
      } catch (error) {
        throw new PracticeError(toPracticeErrorCode(error, "engine-runtime"));
      }
    },
    cancelTake,
    async dispose() {
      await cancelTake();
      const r = runner;
      runner = null;
      await r?.release();
    },
  };
}
