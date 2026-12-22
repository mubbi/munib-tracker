import { createFastConformerRunner } from "@/lib/speech/fastconformer-runner";

import { createChunker } from "../audio/resample";
import { PracticeError, reportPracticeError, toPracticeErrorCode } from "../error-codes";
import { mapTilawaEvent, type TilawaMessage } from "../map-legacy-tilawa-event";
import type { LoadedModelAssets } from "../model/types";
import type { CompanionEvent, EngineId, Passage } from "../types";
import { createFastConformerFollower, type FastConformerFollower } from "./fastconformer-follower";
import { CHUNK_MS, createTilawaV3Engine, MAX_QUEUE_MS } from "./tilawa-v3";
import type { EnginePlatform, OrtNamespace, RecitationEngine } from "./types";

export { CHUNK_MS, MAX_QUEUE_MS };

/**
 * Engine factory (§8). Zipformer runs on `@tilawa/core` 2.x (`tilawa-v3.ts`, D92).
 * FastConformer has no 2.x engine, so it keeps `@tilawa/core` 0.4.0, installed as
 * `@tilawa/core-legacy` and imported dynamically so the reader, home and
 * `__common` bundles never load it:
 * - practice on a known ayah: `fastconformer-follower.ts` judges the take with the
 *   pronunciation check's forced alignment (no Tilawa tracker);
 * - free recitation (recite-to-find, D68): 0.4.0's FastConformer recognition
 *   session ("which ayah is this?" over the whole Qur'an), its verse-level
 *   messages mapped by `map-legacy-tilawa-event.ts`.
 *
 * Audio is never dropped: chunks are {@link CHUNK_MS} long and up to
 * {@link MAX_QUEUE_MS} may wait while the phone is busy.
 */

export type TilawaEngineOptions = {
  /** Recite-to-find: no passage, whole-Qur'an lookup, verse-level events. */
  freeRecitation?: boolean;
};

type RecognitionLike = {
  feed(samples: Float32Array): Promise<TilawaMessage[]>;
  stop(): Promise<TilawaMessage[]>;
  reset(): void;
};

type QuranRow = { surah: number; ayah: number; text_uthmani?: string };

const loadLegacyTilawa = () => import("@tilawa/core-legacy");

function fastconformerWordsFactory(quran: unknown): (surah: number, ayah: number) => string[] {
  const index = new Map<string, string>();
  if (Array.isArray(quran)) {
    for (const row of quran as QuranRow[]) {
      if (row?.text_uthmani) index.set(`${row.surah}:${row.ayah}`, row.text_uthmani);
    }
  }
  return (surah, ayah) => (index.get(`${surah}:${ayah}`) ?? "").split(/\s+/).filter(Boolean);
}

export async function createTilawaEngine(
  engineId: EngineId,
  assets: LoadedModelAssets,
  platform: EnginePlatform,
  engineOptions: TilawaEngineOptions = {},
): Promise<RecitationEngine> {
  if (engineId === "tilawa-zipformer") return createTilawaV3Engine(assets, platform, engineOptions);
  return createFastConformerEngine(assets, platform, engineOptions);
}

async function createFastConformerEngine(
  assets: LoadedModelAssets,
  platform: EnginePlatform,
  engineOptions: TilawaEngineOptions,
): Promise<RecitationEngine> {
  const free = engineOptions.freeRecitation === true;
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

  let busy = false;
  let disposed = false;
  let active = false;
  let failed = false;

  const fail = (error: unknown, phase: string) => {
    if (failed) return;
    failed = true;
    const code = toPracticeErrorCode(error, "engine-runtime");
    reportPracticeError(error, code, phase);
    emit({ type: "failed", code });
  };

  const quran = assets.json["quran.json"];
  // Shared with hands-free tasbeeh / pronunciation (lib/speech/fastconformer-runner).
  // The adapter keeps owning the session's release (dispose below).
  const runner = createFastConformerRunner(ort, inference);
  /** Practice on a known ayah. Free recitation keeps Tilawa 0.4.0's recognition session. */
  const follower: FastConformerFollower | null = free
    ? null
    : createFastConformerFollower({
        runner,
        assets,
        onUpdate: (update) => {
          if (disposed || failed) return;
          const { surah, ayah } = update;
          if (update.verdicts.length)
            emit({ type: "verdicts", surah, ayah, words: update.verdicts });
          // The cursor only: words are marked by the verdicts, never by accumulation.
          emit({
            type: "position",
            surah,
            ayah,
            engineWord: update.cursor,
            totalWords: update.totalWords,
            matched: [],
          });
        },
        onError: (error) => fail(error, "engine-feed"),
      });
  const recognition = free
    ? ((await (
        await loadLegacyTilawa()
      ).createRecognitionSession({
        engine: "fastconformer",
        runner,
        assets: {
          vocab: assets.json["vocab.json"] as Record<string, string>,
          quranCtcTokens: assets.json["quran_ctc_tokens.json"] as never,
          quran: quran as unknown[],
        },
      })) as unknown as RecognitionLike)
    : null;
  const freeWords = fastconformerWordsFactory(quran);
  const options = { confirmedMismatchEnabled: false, verseEvents: free };
  const chunker = createChunker(CHUNK_MS, MAX_QUEUE_MS);

  const handle = (messages: TilawaMessage[] | undefined) => {
    for (const message of messages ?? []) {
      const event = mapTilawaEvent(message, options);
      if (event) emit(event);
    }
  };

  const drain = async (flush = false) => {
    if (busy || disposed) return;
    busy = true;
    try {
      for (;;) {
        const chunk = chunker.take(flush);
        if (!chunk || disposed) break;
        if (follower) follower.feed(chunk);
        else handle(await recognition?.feed(chunk));
      }
    } catch (error) {
      fail(error, "engine-feed");
    } finally {
      busy = false;
    }
  };

  return {
    id: "tilawa-fastconformer",
    get ready() {
      return !disposed;
    },
    // The follower flags words (calibrated "skipped or unclear"); free recitation never does.
    confirmsMismatches: follower != null,

    async start(passage: Passage) {
      chunker.reset();
      failed = false;
      active = true;
      if (follower) {
        if (!follower.start(passage.surah, passage.ayahStart)) {
          throw new PracticeError("engine-runtime", "ayah missing from the listener corpus");
        }
      } else {
        recognition?.reset();
      }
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
      // Wait for an in-flight feed, then flush what is queued.
      while (busy) await new Promise((r) => setTimeout(r, 20));
      await drain(true);
      try {
        if (failed) follower?.reset();
        else if (follower) await follower.stop();
        else handle(await recognition?.stop());
      } catch (error) {
        fail(error, "engine-stop");
      }
      emit({ type: "completed" });
    },

    async dispose() {
      disposed = true;
      active = false;
      chunker.reset();
      follower?.reset();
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
      return follower?.words(surah, ayah) ?? freeWords(surah, ayah);
    },
  };
}
