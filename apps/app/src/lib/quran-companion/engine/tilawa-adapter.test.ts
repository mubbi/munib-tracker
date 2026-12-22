import {
  READ_CLEAR,
  TOY_BLANK,
  TOY_ROWS,
  TOY_VOCAB,
  toyLogprobs,
} from "@/test-support/quran-pronunciation";

import type { LoadedModelAssets } from "../model/types";
import { createTilawaEngine } from "./tilawa-adapter";
import type { EnginePlatform, OrtNamespace } from "./types";

const mockCapture = jest.fn();
jest.mock("@/lib/sentry", () => ({
  captureAppException: (...args: unknown[]) => mockCapture(...args),
}));

const ASSETS: LoadedModelAssets = { json: {} };

function makePlatform(overrides: Partial<EnginePlatform> = {}): EnginePlatform {
  const ort = {
    Tensor: class {},
    InferenceSession: { create: jest.fn() },
  } as unknown as OrtNamespace;
  return {
    loadOrt: jest.fn(async () => ort),
    createSession: jest.fn(async () => ({ run: jest.fn(), outputNames: [] })),
    ...overrides,
  };
}

const rejecting = (message: string) =>
  jest.fn(async () => {
    throw new Error(message);
  });

beforeEach(() => mockCapture.mockClear());

// Init failures happen before any engine package is imported (both engines).
describe("createTilawaEngine init failures", () => {
  it("classifies ORT load failures and reports them", async () => {
    const platform = makePlatform({ loadOrt: rejecting("WebAssembly not supported") });
    await expect(createTilawaEngine("tilawa-zipformer", ASSETS, platform)).rejects.toMatchObject({
      code: "runtime-unsupported",
    });
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-init" }) }),
    );
  });

  it("defaults session failures to engine-init-failed", async () => {
    const platform = makePlatform({ createSession: rejecting("bad graph") });
    await expect(createTilawaEngine("tilawa-zipformer", ASSETS, platform)).rejects.toMatchObject({
      code: "engine-init-failed",
      message: "bad graph",
    });
  });
});

// FastConformer free recitation runs on `@tilawa/core` 0.4.0 (`@tilawa/core-legacy`),
// which only exposes an ESM `import` condition: a virtual mock stands in for it.
// The Zipformer v3 engine has its own suite (`tilawa-v3.test.ts`).
type Msg = { type: string; [key: string]: unknown };
jest.mock("@tilawa/core-legacy", () => ({ createRecognitionSession: jest.fn() }), {
  virtual: true,
});

const PASSAGE = { surah: 2, ayahStart: 255, ayahEnd: 255 };
/** Half a second of 16 kHz audio: three 160 ms chunks, the rest flushed on stop. */
const HALF_SECOND = new Float32Array(8000);

type Engine = Awaited<ReturnType<typeof createTilawaEngine>>;

async function feedAndStop(engine: Engine) {
  engine.feed(HALF_SECOND);
  await engine.stop();
}

function record(engine: Engine): unknown[] {
  const events: unknown[] = [];
  engine.subscribe((e) => events.push(e));
  return events;
}

const types = (events: unknown[]) => events.map((e) => (e as { type: string }).type);

describe("createTilawaEngine (FastConformer)", () => {
  const fc = {
    feed: jest.fn(async (_samples: Float32Array): Promise<Msg[]> => []),
    stop: jest.fn(async (): Promise<Msg[]> => []),
    reset: jest.fn(),
  };
  const createRecognitionSession = jest.requireMock("@tilawa/core-legacy")
    .createRecognitionSession as jest.Mock;
  const QURAN = [{ surah: 1, ayah: 1, text_uthmani: "بِسْمِ  ٱللَّهِ" }, { surah: 1, ayah: 2 }, null];
  const TOY_ASSETS: LoadedModelAssets = {
    json: {
      "vocab.json": TOY_VOCAB,
      "export_metadata.json": { blank_id: TOY_BLANK },
      "quran.json": TOY_ROWS,
    },
  };
  /** A session whose model always hears the toy ayah "بسم ربك قل" read clearly. */
  const hearingPlatform = () => {
    const matrix = toyLogprobs(READ_CLEAR);
    const run = jest.fn(async () => ({
      log_probs: { data: matrix.logprobs, dims: [1, matrix.timeSteps, matrix.vocabSize] },
    }));
    const platform = makePlatform({
      createSession: jest.fn(async () => ({ run, outputNames: ["log_probs"] })),
    });
    return { platform, run };
  };

  beforeEach(() => {
    for (const fn of Object.values(fc)) fn.mockClear();
    createRecognitionSession.mockReset().mockResolvedValue(fc);
  });

  it("practice: follows the known ayah itself, without Tilawa's whole-Qur'an tracker", async () => {
    const { platform, run } = hearingPlatform();
    const engine = await createTilawaEngine("tilawa-fastconformer", TOY_ASSETS, platform);
    expect(createRecognitionSession).not.toHaveBeenCalled();
    expect(engine.confirmsMismatches).toBe(true);
    // The ayah as shown: a first ayah without the corpus's basmala prefix.
    expect(engine.engineWords(5, 1)).toEqual(["بسم", "ربك", "قل"]);
    expect(engine.engineWords(9, 9)).toEqual([]);
    const events = record(engine);
    await engine.start({ surah: 5, ayahStart: 2, ayahEnd: 2 }, "correction");
    await feedAndStop(engine);
    expect(run).toHaveBeenCalled();
    // Words are marked by verdicts (only changes are sent); position carries the cursor.
    const marked = (events as { type: string; words?: { engineWord: number; verdict: string }[] }[])
      .filter((e) => e.type === "verdicts")
      .flatMap((e) => e.words ?? []);
    expect(marked).toEqual([
      { engineWord: 0, verdict: "heard" },
      { engineWord: 1, verdict: "heard" },
      { engineWord: 2, verdict: "heard" },
    ]);
    expect(events.slice(-2)).toEqual([
      { type: "position", surah: 5, ayah: 2, engineWord: 2, totalWords: 3, matched: [] },
      { type: "completed" },
    ]);
    await engine.dispose();
  });

  it("practice: a model failure fails the take once", async () => {
    const { platform, run } = hearingPlatform();
    run.mockRejectedValue(new Error("onnx exploded"));
    const engine = await createTilawaEngine("tilawa-fastconformer", TOY_ASSETS, platform);
    const events = record(engine);
    await engine.start({ surah: 5, ayahStart: 2, ayahEnd: 2 }, "tracking");
    await feedAndStop(engine);
    expect(types(events)).toEqual(["started", "failed", "completed"]);
  });

  it("practice: refuses an ayah the listener corpus lacks", async () => {
    const { platform } = hearingPlatform();
    const engine = await createTilawaEngine("tilawa-fastconformer", TOY_ASSETS, platform);
    await expect(engine.start(PASSAGE, "tracking")).rejects.toMatchObject({
      code: "engine-runtime",
    });
  });

  it("free recitation: builds Tilawa's recognition session from the bundled files", async () => {
    const vocab = { "0": "a" };
    const tokens = [[1, 2]];
    const engine = await createTilawaEngine(
      "tilawa-fastconformer",
      {
        json: { "vocab.json": vocab, "quran_ctc_tokens.json": tokens, "quran.json": QURAN },
      },
      makePlatform(),
      { freeRecitation: true },
    );
    expect(createRecognitionSession).toHaveBeenCalledWith({
      engine: "fastconformer",
      runner: expect.objectContaining({ run: expect.any(Function) }),
      assets: { vocab, quranCtcTokens: tokens, quran: QURAN },
    });
    expect(engine.engineWords(1, 1)).toEqual(["بِسْمِ", "ٱللَّهِ"]);
    expect(engine.engineWords(1, 2)).toEqual([]);
    expect(engine.engineWords(9, 9)).toEqual([]);
  });

  it("free recitation: has no engine words without a Qur'an text list", async () => {
    const engine = await createTilawaEngine("tilawa-fastconformer", ASSETS, makePlatform(), {
      freeRecitation: true,
    });
    expect(engine.engineWords(1, 1)).toEqual([]);
  });

  it("free recitation: resets, feeds and stops the recognition session", async () => {
    fc.feed.mockResolvedValueOnce([{ type: "verse_match", surah: 1, ayah: 1, confidence: 0.9 }]);
    const engine = await createTilawaEngine("tilawa-fastconformer", ASSETS, makePlatform(), {
      freeRecitation: true,
    });
    const events = record(engine);
    await engine.start(PASSAGE, "correction");
    expect(fc.reset).toHaveBeenCalledTimes(1);
    await feedAndStop(engine);
    expect(fc.feed).toHaveBeenCalled();
    expect(fc.stop).toHaveBeenCalledTimes(1);
    expect(types(events)).toEqual(["started", "verseMatch", "completed"]);
  });
});

describe("createTilawaEngine (FastConformer free recitation) lifecycle", () => {
  const fc = {
    feed: jest.fn(async (_samples: Float32Array): Promise<Msg[]> => []),
    stop: jest.fn(async (): Promise<Msg[]> => []),
    reset: jest.fn(),
  };
  const createRecognitionSession = jest.requireMock("@tilawa/core-legacy")
    .createRecognitionSession as jest.Mock;
  const free = (platform = makePlatform()) =>
    createTilawaEngine("tilawa-fastconformer", ASSETS, platform, { freeRecitation: true });

  beforeEach(() => {
    for (const fn of Object.values(fc)) fn.mockReset();
    fc.feed.mockResolvedValue([]);
    fc.stop.mockResolvedValue([]);
    createRecognitionSession.mockReset().mockResolvedValue(fc);
  });

  it("hands the engine 160 ms chunks and keeps every sample", async () => {
    const engine = await free();
    await engine.start(PASSAGE, "tracking");
    await feedAndStop(engine);
    expect(fc.feed.mock.calls.map(([samples]) => samples.length)).toEqual([2560, 2560, 2560, 320]);
  });

  it("ignores audio before start, and stop before start", async () => {
    const engine = await free();
    const events = record(engine);
    engine.feed(HALF_SECOND);
    await engine.stop();
    expect(fc.feed).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("fails once on a feed error and skips the engine stop", async () => {
    fc.feed.mockRejectedValue(new Error("onnx exploded"));
    const engine = await free();
    const events = record(engine);
    await engine.start(PASSAGE, "tracking");
    engine.feed(new Float32Array(16_000));
    await new Promise((r) => setTimeout(r, 0));
    engine.feed(HALF_SECOND);
    await engine.stop();
    expect(types(events)).toEqual(["started", "failed", "completed"]);
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(fc.stop).not.toHaveBeenCalled();
  });

  it("reports a stop error as a failure before completing", async () => {
    fc.stop.mockRejectedValue(new Error("stop failed"));
    const engine = await free();
    const events = record(engine);
    await engine.start(PASSAGE, "tracking");
    await engine.stop();
    expect(types(events)).toEqual(["started", "failed", "completed"]);
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-stop" }) }),
    );
  });

  it("stops feeding once disposed and swallows a failing session release", async () => {
    const release = jest.fn(async () => {
      throw new Error("already released");
    });
    const engine = await free(
      makePlatform({
        createSession: jest.fn(async () => ({ run: jest.fn(), outputNames: [], release })),
      }),
    );
    await engine.start(PASSAGE, "tracking");
    await expect(engine.dispose()).resolves.toBeUndefined();
    expect(engine.ready).toBe(false);
    engine.feed(HALF_SECOND);
    expect(fc.feed).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
