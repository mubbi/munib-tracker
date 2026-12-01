import { RECITATION_MODELS } from "@/constants/recitation-models";
import { createFastConformerRunner } from "@/lib/speech/fastconformer-runner";

import { createChunker } from "../audio/resample";
import { PracticeError, reportPracticeError, toPracticeErrorCode } from "../error-codes";
import { mapTilawaEvent, type TilawaMessage } from "../map-tilawa-event";
import type { LoadedModelAssets } from "../model/types";
import type { CompanionEvent, EngineId, Passage } from "../types";
import { createFastConformerFollower, type FastConformerFollower } from "./fastconformer-follower";
import type { EngineMode, EnginePlatform, OrtNamespace, RecitationEngine } from "./types";
import { ayahVerdicts, type EngineVerdict } from "./zipformer-verdicts";

/**
 * Shared Tilawa adapter (§8). `@tilawa/core` is imported dynamically so the
 * reader, home and `__common` bundles never load it — only the practice route.
 *
 * Correction issues are acknowledged with `review_later` straight away: the
 * session screen never pauses a take mid-word (§9.2), and acknowledging lets the
 * controller raise the next issue in the same take.
 *
 * Practice knows the ayah of every take, so neither engine searches for it:
 * - Zipformer: `setAnchor` (munib-tracker patch of `@tilawa/core`) starts the
 *   tracker on the ayah's first word as soon as recitation is heard (after an
 *   isti'adha / basmala), in tracking and correction mode alike. Without it,
 *   Follow mode (tracking, no expected passage) had to win a whole-Qur'an search
 *   first — on a one-ayah take the words showed seconds late or never — and the
 *   other modes waited for 12 phonemes.
 * - FastConformer: `fastconformer-follower.ts` judges the take against the ayah
 *   with the pronunciation check's forced alignment, instead of Tilawa's "which
 *   ayah is this?" tracker.
 *
 * Zipformer practice is judged from the engine's own per-word verdicts
 * (`takeVerdicts`, same patch; rules and measurements in `zipformer-verdicts.ts`):
 * finished words during the take, every word when it ends. The engine then runs
 * in tracking mode for every practice mode — its correction mode (issue →
 * `review_later` → restart at the next word) caught no more of the test mistakes
 * and flagged about 2.5× as many correct neighbouring words. An unpatched build
 * falls back to the old mode / expected-passage wiring.
 *
 * Audio is never dropped: chunks are {@link CHUNK_MS} long (the model's own
 * step decides when it runs, so small chunks only cut the wait) and up to
 * {@link MAX_QUEUE_MS} may wait while the phone is busy.
 *
 * Free recitation (recite-to-find, D68): `freeRecitation: true` builds the same
 * engine for "which ayah is this?" instead of a known passage. The Zipformer
 * session is created with `stayOnSurah: false` (so it can relocate anywhere in
 * the Qur'an when the reciter moves on), always runs in tracking mode with no
 * expected passage, and the mapper also forwards the verse-level messages
 * (`verse_match` → `verseMatch`, `verse_candidate` → `verseCandidates`,
 * `final_sequence` → `verseSequence`). FastConformer already discovers over the
 * whole Qur'an, so only the mapping changes for it.
 */

export type TilawaEngineOptions = {
  /** Recite-to-find: no passage, whole-Qur'an lookup, verse-level events. */
  freeRecitation?: boolean;
};

/** Chunk handed to the engine per feed. */
export const CHUNK_MS = 160;
/** Audio that may wait for a busy engine before the oldest is dropped. */
export const MAX_QUEUE_MS = 30_000;

type ZipformerLike = {
  feed(samples: Float32Array): Promise<TilawaMessage[]>;
  stop(): Promise<TilawaMessage[]>;
  reset(): TilawaMessage[];
  setMode(mode: EngineMode): TilawaMessage[];
  setExpected(passage: { surah: number; ayah: number; ayahEnd?: number } | null): void;
  /** munib-tracker patch (`patches/@tilawa__core@0.4.0.patch`); absent on an unpatched build. */
  setAnchor?(passage: { surah: number; ayah: number } | null): void;
  /** Same patch: settled verdicts of every word judged in this take. */
  takeVerdicts?(): EngineVerdict[];
  correct(action: "review_later"): TilawaMessage[];
};

type FastConformerLike = {
  feed(samples: Float32Array): Promise<TilawaMessage[]>;
  stop(): Promise<TilawaMessage[]>;
  reset(): void;
};

type CorpusJson = { surahs?: { ayahs?: { w?: [string, string, string][] }[] }[] };
type QuranRow = { surah: number; ayah: number; text_uthmani?: string };

function zipformerWords(corpus: unknown, surah: number, ayah: number): string[] {
  const c = corpus as CorpusJson;
  const words = c?.surahs?.[surah - 1]?.ayahs?.[ayah - 1]?.w;
  return Array.isArray(words) ? words.map((w) => w?.[2] ?? "") : [];
}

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
  const spec = RECITATION_MODELS[engineId];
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

  const tilawa = await import("@tilawa/core");
  let zipformer: ZipformerLike | null = null;
  let fastconformer: FastConformerLike | null = null;
  /** FastConformer on a known ayah (practice). Free recitation keeps Tilawa's tracker. */
  let follower: FastConformerFollower | null = null;
  let engineWords: (surah: number, ayah: number) => string[];

  if (engineId === "tilawa-zipformer") {
    const corpus = assets.json["zipformer_quran.json"];
    zipformer = (await tilawa.createZipformerSession({
      session: inference as never,
      Tensor: ort.Tensor as never,
      corpus,
      // Practice stays on the passage's surah; free lookup must be able to move.
      stayOnSurah: !free,
    })) as unknown as ZipformerLike;
    engineWords = (s, a) => zipformerWords(corpus, s, a);
  } else {
    const quran = assets.json["quran.json"];
    // Shared with hands-free tasbeeh / pronunciation (lib/speech/fastconformer-runner).
    // The adapter keeps owning the session's release (dispose below).
    const runner = createFastConformerRunner(ort, inference);
    if (!free) {
      follower = createFastConformerFollower({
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
    }
    const session = free
      ? await tilawa.createRecognitionSession({
          engine: "fastconformer",
          runner,
          assets: {
            vocab: assets.json["vocab.json"] as Record<string, string>,
            quranCtcTokens: assets.json["quran_ctc_tokens.json"] as never,
            quran: quran as unknown[],
          },
        })
      : null;
    fastconformer = session as unknown as FastConformerLike | null;
    const freeWords = fastconformerWordsFactory(quran);
    engineWords = (s, a) => follower?.words(s, a) ?? freeWords(s, a);
  }

  let busy = false;
  let disposed = false;
  let active = false;
  let failed = false;

  const options = {
    confirmedMismatchEnabled: !free && spec.confirmedMismatchEnabled && spec.supportsCorrection,
    verseEvents: free,
  };
  const chunker = createChunker(CHUNK_MS, MAX_QUEUE_MS);

  /** Zipformer practice on a patched build: words are marked from the engine's verdicts. */
  const judged =
    !free &&
    typeof zipformer?.takeVerdicts === "function" &&
    typeof zipformer.setAnchor === "function";
  /** The take's ayah and the verdicts already sent for it. */
  let take: { surah: number; ayah: number } | null = null;
  let sent = new Map<number, string>();

  /** Send the verdicts that changed. `before`: only words the reciter has finished. */
  const emitVerdicts = (before?: number): Map<number, string> => {
    if (!judged || !take || !zipformer?.takeVerdicts) return sent;
    const current = ayahVerdicts(zipformer.takeVerdicts(), take.surah, take.ayah, before);
    const words = [...current]
      .filter(([word, verdict]) => sent.get(word) !== verdict)
      .map(([engineWord, verdict]) => ({ engineWord, verdict }));
    for (const { engineWord, verdict } of words) sent.set(engineWord, verdict);
    if (words.length) emit({ type: "verdicts", surah: take.surah, ayah: take.ayah, words });
    return sent;
  };

  const handle = (messages: TilawaMessage[] | undefined) => {
    for (const message of messages ?? []) {
      let event = mapTilawaEvent(message, options);
      if (event?.type === "position" && judged && take?.ayah === event.ayah) {
        // The engine lists "unsure" words as matched; the verdicts decide instead.
        const verdicts = emitVerdicts(event.engineWord);
        const matched = event.matched.filter((w) => (verdicts.get(w) ?? "heard") === "heard");
        event = { ...event, matched };
      }
      if (event) emit(event);
      if (message.type === "correction" && zipformer) {
        const state = (message as Extract<TilawaMessage, { type: "correction" }>).state;
        if (state?.phase === "error") handle(zipformer.correct("review_later"));
      }
    }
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
        if (!chunk || disposed) break;
        if (follower) follower.feed(chunk);
        else handle(await (zipformer ?? fastconformer)?.feed(chunk));
      }
    } catch (error) {
      fail(error, "engine-feed");
    } finally {
      busy = false;
    }
  };

  return {
    id: engineId,
    get ready() {
      return !disposed;
    },
    // The FastConformer follower flags words too (calibrated "skipped or unclear").
    confirmsMismatches: options.confirmedMismatchEnabled || follower != null,

    async start(passage: Passage, mode: EngineMode) {
      chunker.reset();
      failed = false;
      active = true;
      take = free ? null : { surah: passage.surah, ayah: passage.ayahStart };
      sent = new Map();
      if (zipformer) {
        handle(zipformer.reset());
        const engineMode = free || judged || !spec.supportsCorrection ? "tracking" : mode;
        handle(zipformer.setMode(engineMode));
        // Free recitation never has an expected passage (whole-Qur'an lookup).
        zipformer.setExpected(
          !free && engineMode === "correction"
            ? { surah: passage.surah, ayah: passage.ayahStart, ayahEnd: passage.ayahEnd }
            : null,
        );
        // The take's ayah is known: lock onto it instead of searching for it.
        zipformer.setAnchor?.(free ? null : { surah: passage.surah, ayah: passage.ayahStart });
      } else if (follower) {
        if (!follower.start(passage.surah, passage.ayahStart)) {
          throw new PracticeError("engine-runtime", "ayah missing from the listener corpus");
        }
      } else {
        fastconformer?.reset();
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
        if (failed) {
          follower?.reset();
        } else if (follower) {
          await follower.stop();
        } else {
          handle(await (zipformer ?? fastconformer)?.stop());
          // The take is over: every word's verdict, the last one included.
          emitVerdicts();
        }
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
      return engineWords(surah, ayah);
    },
  };
}
