import type { EngineEvent, ReferenceAssetV3, TilawaSession } from "@tilawa/core";

import { RECITATION_MODELS, TILAWA_V3_MODEL_ID } from "@/constants/recitation-models";

import { createChunker } from "../audio/resample";
import { PracticeError, reportPracticeError, toPracticeErrorCode } from "../error-codes";
import {
  createFreeMapper,
  createTakeMapper,
  type FreeMapper,
  type TakeMapper,
} from "../map-tilawa-event";
import type { LoadedModelAssets } from "../model/types";
import type { CompanionEvent, Passage } from "../types";
import { loadedModel, pinnedTier, sessionBackend } from "./tilawa-backend";
import type { EnginePlatform, OrtNamespace, RecitationEngine } from "./types";

/**
 * The Zipformer listener on `@tilawa/core` 2.x (§8, D92): the v3 streaming model
 * (`tilawa-v3-lite-c16-l256-int8@1`, MIT) and the `ref-v3` reference, both
 * downloaded and checksum-verified by the app's model store (D91), never by Tilawa.
 *
 * - **No telemetry, no network.** The engine is built with `createEngine`, the
 *   runtime-neutral entry: it only runs the model it is given. `createTilawa`
 *   (which downloads from tilawa.dev and sends usage telemetry unless
 *   `telemetry: false`) and the v5 word verifier are never used
 *   (`tilawa-telemetry-guard.test.ts`).
 * - **The app's ORT session.** The model runs on the shared, warmed session from
 *   `lib/speech/session-cache` with the app's session options; `tilawa-backend.ts`
 *   adapts it to Tilawa's `InferenceBackend`.
 * - **Practice** is one memorization session per take over the take's ayah: the
 *   tracker stays inside it and the checker judges against it. Events are mapped
 *   by `createTakeMapper` (`map-tilawa-event.ts`). Every practice mode runs the
 *   same session; the mode only changes what the screen shows.
 * - **Free recitation** (recite-to-find, D68) is a free-recitation session over
 *   the whole Qur'an, mapped by `createFreeMapper`.
 * - Session policy: upstream defaults (`confirm` 2.5 s after the word,
 *   `minConfidence` 0.6, self-corrections not counted) — the settings upstream's
 *   published precision was measured with. `end()` decides every open mistake.
 *
 * Audio is never dropped: chunks are {@link CHUNK_MS} long and up to
 * {@link MAX_QUEUE_MS} may wait while the phone is busy.
 */

/** The reference file the store loads as JSON. */
export const TILAWA_V3_REFERENCE_FILE = "ref-v3.json";

/** Chunk handed to the engine per push. */
export const CHUNK_MS = 160;
/** Audio that may wait for a busy engine before the oldest is dropped. */
export const MAX_QUEUE_MS = 30_000;
const SAMPLE_RATE = 16_000;

export type TilawaV3Options = {
  /** Recite-to-find: no passage, whole-Qur'an lookup, verse-level events. */
  freeRecitation?: boolean;
};

/** The v3 engine; `idle()` is for the eval script and tests (the screens never wait on it). */
export type TilawaV3Engine = RecitationEngine & {
  /** Resolves once every whole chunk fed so far has been through the model. */
  idle(): Promise<void>;
};

const loadTilawaCore = () => import("@tilawa/core");

/** Uthmani words per ayah from `ref-v3` (`WordRef.word` is 1-based into this list). */
function wordIndex(reference: ReferenceAssetV3): (surah: number, ayah: number) => string[] {
  const index = new Map<string, string[]>();
  for (const row of Array.isArray(reference?.ayahs) ? reference.ayahs : []) {
    if (Array.isArray(row?.w)) index.set(`${row.s}:${row.a}`, row.w);
  }
  return (surah, ayah) => index.get(`${surah}:${ayah}`) ?? [];
}

export async function createTilawaV3Engine(
  assets: LoadedModelAssets,
  platform: EnginePlatform,
  options: TilawaV3Options = {},
): Promise<TilawaV3Engine> {
  const spec = RECITATION_MODELS["tilawa-zipformer"];
  const free = options.freeRecitation === true;
  const listeners = new Set<(event: CompanionEvent) => void>();
  const emit = (event: CompanionEvent) => {
    for (const l of listeners) l(event);
  };

  let ort: OrtNamespace;
  let inference: Awaited<ReturnType<EnginePlatform["createSession"]>>;
  try {
    ort = await platform.loadOrt();
    inference = await platform.createSession(ort, assets);
  } catch (error) {
    const code = toPracticeErrorCode(error, "engine-init-failed");
    reportPracticeError(error, code, "engine-init");
    throw new PracticeError(code, (error as Error)?.message);
  }

  let tilawa: Awaited<ReturnType<typeof loadTilawaCore>>;
  let engine: ReturnType<typeof tilawa.createEngine>;
  let words: (surah: number, ayah: number) => string[];
  try {
    tilawa = await loadTilawaCore();
    const modelFile = spec.files.find((f) => f.kind === "model");
    const tier = pinnedTier(tilawa.MODEL_REGISTRY, TILAWA_V3_MODEL_ID, modelFile?.sha256 ?? "");
    const reference = assets.json[TILAWA_V3_REFERENCE_FILE] as ReferenceAssetV3 | undefined;
    if (!reference) throw new PracticeError("model-missing", "ref-v3.json not loaded");
    words = wordIndex(reference);
    engine = tilawa.createEngine({
      reference: tilawa.loadReferenceIndex(reference),
      model: loadedModel(tier, sessionBackend(ort, inference, "onnxruntime")),
      info: { tier: tier.tier, modelRelease: tier.version, modelSha256: tier.sha256 },
    });
  } catch (error) {
    await inference.release?.().catch(() => {});
    const code = toPracticeErrorCode(error, "engine-init-failed");
    reportPracticeError(error, code, "engine-init");
    throw new PracticeError(code, (error as Error)?.message);
  }

  const chunker = createChunker(CHUNK_MS, MAX_QUEUE_MS);
  let session: TilawaSession | null = null;
  let unsubscribe: (() => void) | null = null;
  let mapper: TakeMapper | FreeMapper | null = null;
  /** Free recitation: the take's events, for `ayahsRecited` at the end. */
  let freeEvents: EngineEvent[] = [];
  let busy = false;
  let disposed = false;
  let active = false;
  let failed = false;

  const closeSession = () => {
    unsubscribe?.();
    unsubscribe = null;
    session?.dispose();
    session = null;
  };

  const fail = (error: unknown, phase: string) => {
    if (failed) return;
    failed = true;
    const code = toPracticeErrorCode(error, "engine-runtime");
    reportPracticeError(error, code, phase);
    emit({ type: "failed", code });
  };

  const drain = async (flush = false) => {
    if (busy || disposed) return;
    busy = true;
    try {
      for (;;) {
        const chunk = chunker.take(flush);
        if (!chunk || disposed || !session) break;
        await session.pushAudio(chunk, SAMPLE_RATE);
      }
    } catch (error) {
      fail(error, "engine-feed");
    } finally {
      busy = false;
    }
  };

  return {
    id: "tilawa-zipformer",
    get ready() {
      return !disposed;
    },
    confirmsMismatches: !free && spec.confirmedMismatchEnabled,

    async start(passage: Passage) {
      closeSession();
      chunker.reset();
      failed = false;
      freeEvents = [];
      const { surah, ayahStart: ayah } = passage;
      try {
        if (free) {
          const freeMapper = createFreeMapper((s, a) => words(s, a).length);
          mapper = freeMapper;
          session = engine.startFreeRecitation();
        } else {
          const totalWords = words(surah, ayah).length;
          if (!totalWords) throw new PracticeError("engine-runtime", "ayah missing from ref-v3");
          mapper = createTakeMapper({
            surah,
            ayah,
            totalWords,
            confirmedMismatchEnabled: spec.confirmedMismatchEnabled,
          });
          session = engine.startMemorization({ surah, fromAyah: ayah, toAyah: ayah });
        }
      } catch (error) {
        throw error instanceof PracticeError
          ? error
          : new PracticeError("engine-runtime", (error as Error)?.message);
      }
      const current = mapper;
      unsubscribe = session.subscribe((event) => {
        if (disposed || failed) return;
        if (free) freeEvents.push(event);
        for (const mapped of current.push(event)) emit(mapped);
      });
      active = true;
      emit({ type: "started" });
    },

    feed(pcm) {
      if (!active || disposed || failed) return;
      chunker.push(pcm);
      void drain();
    },

    async stop() {
      if (!active) return;
      active = false;
      // Wait for an in-flight push, then flush what is queued.
      while (busy) await new Promise((r) => setTimeout(r, 20));
      await drain(true);
      try {
        if (!failed && session) {
          await session.end();
          if (free && mapper && "finish" in mapper) {
            for (const mapped of mapper.finish(tilawa.ayahsRecited(freeEvents))) emit(mapped);
          }
        }
      } catch (error) {
        fail(error, "engine-stop");
      }
      closeSession();
      emit({ type: "completed" });
    },

    async dispose() {
      disposed = true;
      active = false;
      chunker.reset();
      closeSession();
      listeners.clear();
      try {
        await inference.release?.();
      } catch {
        // already released
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    engineWords(surah, ayah) {
      return words(surah, ayah);
    },

    async idle() {
      while (busy) await new Promise((r) => setTimeout(r, 1));
    },
  };
}
