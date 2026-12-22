import { TILAWA_V3_MODEL_ID } from "@/constants/recitation-models";
import type { OrtNamespace } from "@/lib/quran-companion/engine/types";

import {
  createFastConformerRunner,
  FASTCONFORMER_SAMPLE_RATE,
  type OrtInferenceSession,
} from "./fastconformer-runner";

/**
 * One throw-away inference right after a speech session is created, so the
 * first real chunk does not pay ORT's first-run costs (kernel selection, arena
 * and buffer allocation, wasm JIT tiers) while the reciter is already talking.
 *
 * The feed goes through the same path the features use — the FastConformer
 * runner (`audio_signal` + `length`) on a throw-away runner, or the Tilawa v3
 * Zipformer graph's own feed (one window of zero fbank frames, `x`, with zero
 * cache states, shaped from the pinned tier's manifest in `@tilawa/core`) — so no
 * feature state is touched. Warm-up is best effort: it never throws; a real
 * failure surfaces on the first real chunk exactly as before.
 */

/** Half a second of silence at 16 kHz. */
export const WARM_UP_SAMPLES = FASTCONFORMER_SAMPLE_RATE / 2;

export type WarmUpKind = "fastconformer" | "zipformer";

/** Which warm-up feed fits this graph, from its input names (null → skip). */
export function warmUpKind(session: Pick<OrtInferenceSession, "inputNames">): WarmUpKind | null {
  const names = session.inputNames ?? [];
  if (names.includes("audio_signal") && names.includes("length")) return "fastconformer";
  if (names.includes("x") && names.some((n) => n.startsWith("cached_"))) return "zipformer";
  return null;
}

const loadTilawaCore = () => import("@tilawa/core");

/** Zero feeds for one Zipformer step: `x` [1, window, mels] plus every cache state. */
async function zipformerWarmUpFeeds(
  ort: Pick<OrtNamespace, "Tensor">,
): Promise<Record<string, unknown>> {
  const { MODEL_REGISTRY } = await loadTilawaCore();
  const manifest = MODEL_REGISTRY.tiers.find((t) => t.id === TILAWA_V3_MODEL_ID)?.manifest;
  if (!manifest) throw new Error("pinned tier missing from @tilawa/core");
  const { window, fbank } = manifest;
  const feeds: Record<string, unknown> = {
    x: new ort.Tensor("float32", new Float32Array(window * fbank.mels), [1, window, fbank.mels]),
  };
  for (const state of manifest.states) {
    const n = state.shape.reduce((a, b) => a * b, 1);
    const data = state.dtype === "int64" ? new BigInt64Array(n) : new Float32Array(n);
    feeds[state.name] = new ort.Tensor(state.dtype, data, state.shape);
  }
  return feeds;
}

/** Run the warm-up inference. Resolves the kind that ran, or null (skipped / failed). */
export async function warmUpSpeechSession(
  ort: Pick<OrtNamespace, "Tensor">,
  session: OrtInferenceSession,
): Promise<WarmUpKind | null> {
  try {
    const kind = warmUpKind(session);
    if (kind === "fastconformer") {
      // No release(): the runner would release the shared session.
      await createFastConformerRunner(ort, session).run(new Float32Array(WARM_UP_SAMPLES));
      return kind;
    }
    if (kind === "zipformer") {
      // `@tilawa/core` is already loaded by the practice route that opens Zipformer.
      await session.run(await zipformerWarmUpFeeds(ort));
      return kind;
    }
  } catch {
    // Best effort only.
  }
  return null;
}
