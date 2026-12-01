import { FASTCONFORMER_FRAME_MS } from "@/lib/speech/fastconformer-runner";

/** Samples per model frame (80 ms at 16 kHz): voiced flags line up with CTC frames. */
const FRAME_SAMPLES = (FASTCONFORMER_FRAME_MS / 1000) * 16_000;
/** Frame RMS below this is silence (Tilawa 0.4.0 `SILENCE_RMS_THRESHOLD`). */
export const SILENCE_RMS = 0.005;

/** Voiced flag per 80 ms frame of `take` (frame RMS against {@link SILENCE_RMS}). Pure. */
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
