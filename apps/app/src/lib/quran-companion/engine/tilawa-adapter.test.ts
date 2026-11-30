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

// Init failures happen before `await import("@tilawa/core")`; the wiring past it
// runs against the virtual `@tilawa/core` mock further down.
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

// `@tilawa/core` only exposes an ESM `import` condition, so Jest cannot resolve
// it; a virtual mock stands in for the Zipformer session.
type Msg = { type: string; [key: string]: unknown };
const mockZipformer = {
  feed: jest.fn(async (_samples: Float32Array): Promise<Msg[]> => []),
  stop: jest.fn(async (): Promise<Msg[]> => []),
  reset: jest.fn((): Msg[] => []),
  setMode: jest.fn((_mode: string): Msg[] => []),
  setExpected: jest.fn(),
  correct: jest.fn((): Msg[] => []),
};
const mockCreateZipformerSession = jest.fn(async (_opts: Record<string, unknown>) => mockZipformer);
jest.mock(
  "@tilawa/core",
  () => ({
    createZipformerSession: (opts: Record<string, unknown>) => mockCreateZipformerSession(opts),
    createRecognitionSession: jest.fn(),
  }),
  { virtual: true },
);

const PASSAGE = { surah: 2, ayahStart: 255, ayahEnd: 255 };
/** Half a second of 16 kHz audio: one full 480 ms chunk for the adapter. */
const HALF_SECOND = new Float32Array(8000);

async function feedAndStop(engine: Awaited<ReturnType<typeof createTilawaEngine>>) {
  engine.feed(HALF_SECOND);
  await engine.stop();
}

describe("createTilawaEngine session options", () => {
  beforeEach(() => {
    mockCreateZipformerSession.mockClear();
    for (const fn of Object.values(mockZipformer)) fn.mockClear();
  });

  it("practice: stays on the surah, sets the expected passage, drops verse messages", async () => {
    mockZipformer.feed.mockResolvedValueOnce([
      { type: "verse_match", surah: 2, ayah: 255, confidence: 0.9 },
      {
        type: "word_progress",
        surah: 2,
        ayah: 255,
        word_index: 1,
        total_words: 50,
        matched_indices: [0, 1],
      },
    ]);
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    expect(mockCreateZipformerSession).toHaveBeenCalledWith(
      expect.objectContaining({ stayOnSurah: true }),
    );
    const events: string[] = [];
    engine.subscribe((e) => events.push(e.type));
    await engine.start(PASSAGE, "correction");
    expect(mockZipformer.setMode).toHaveBeenCalledWith("correction");
    expect(mockZipformer.setExpected).toHaveBeenCalledWith({ surah: 2, ayah: 255, ayahEnd: 255 });
    await feedAndStop(engine);
    expect(events).toEqual(["started", "position", "completed"]);
    await engine.dispose();
  });

  it("free recitation: relocates anywhere, tracking only, no passage, verse events", async () => {
    mockZipformer.feed.mockResolvedValueOnce([
      {
        type: "verse_candidate",
        candidates: [{ surah: 2, ayah: 255, confidence: 0.5, rank: 0, source: "discovery" }],
        stable: false,
        final_flush: false,
      },
      { type: "verse_match", surah: 2, ayah: 255, confidence: 0.92 },
    ]);
    mockZipformer.stop.mockResolvedValueOnce([
      { type: "final_sequence", verses: [{ surah: 2, ayah: 255, confidence: 1 }], confidence: 1 },
    ]);
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform(), {
      freeRecitation: true,
    });
    expect(mockCreateZipformerSession).toHaveBeenCalledWith(
      expect.objectContaining({ stayOnSurah: false }),
    );
    expect(engine.confirmsMismatches).toBe(false);
    const events: unknown[] = [];
    engine.subscribe((e) => events.push(e));
    // A correction request is ignored: free lookup never checks against a passage.
    await engine.start(PASSAGE, "correction");
    expect(mockZipformer.setMode).toHaveBeenCalledWith("tracking");
    expect(mockZipformer.setExpected).toHaveBeenCalledWith(null);
    await feedAndStop(engine);
    expect(events).toEqual([
      { type: "started" },
      {
        type: "verseCandidates",
        candidates: [{ surah: 2, ayah: 255, confidence: 0.5 }],
        stable: false,
        final: false,
      },
      { type: "verseMatch", surah: 2, ayah: 255, confidence: 0.92 },
      { type: "verseSequence", verses: [{ surah: 2, ayah: 255, confidence: 1 }] },
      { type: "completed" },
    ]);
    await engine.dispose();
  });
});

type Engine = Awaited<ReturnType<typeof createTilawaEngine>>;

function record(engine: Engine): unknown[] {
  const events: unknown[] = [];
  engine.subscribe((e) => events.push(e));
  return events;
}

const types = (events: unknown[]) => events.map((e) => (e as { type: string }).type);

describe("createTilawaEngine (Zipformer) lifecycle", () => {
  beforeEach(() => {
    mockCreateZipformerSession.mockClear();
    for (const fn of Object.values(mockZipformer)) {
      fn.mockReset();
    }
    mockZipformer.feed.mockResolvedValue([]);
    mockZipformer.stop.mockResolvedValue([]);
    mockZipformer.reset.mockReturnValue([]);
    mockZipformer.setMode.mockReturnValue([]);
    mockZipformer.correct.mockReturnValue([]);
  });

  it("reads engine words from the corpus, empty when the ayah or corpus is missing", async () => {
    const corpus = { surahs: [{ ayahs: [{ w: [["a", "b", "word"], null, ["x", "y"]] }] }] };
    const engine = await createTilawaEngine(
      "tilawa-zipformer",
      { json: { "zipformer_quran.json": corpus } },
      makePlatform(),
    );
    expect(engine.engineWords(1, 1)).toEqual(["word", "", ""]);
    expect(engine.engineWords(1, 2)).toEqual([]);
    expect(engine.engineWords(3, 1)).toEqual([]);
    const bare = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    expect(bare.engineWords(1, 1)).toEqual([]);
  });

  it("acknowledges an error-phase correction with review_later and maps what follows", async () => {
    mockZipformer.feed.mockResolvedValueOnce([
      { type: "correction", totalWords: 4, state: { phase: "idle", issue: null } },
      {
        type: "correction",
        totalWords: 4,
        state: {
          phase: "error",
          issue: { surah: 2, ayah: 255, word: 1, kind: "unclear_ayah", words: 1 },
        },
      },
    ]);
    mockZipformer.correct.mockReturnValueOnce([
      {
        type: "word_progress",
        surah: 2,
        ayah: 255,
        word_index: 2,
        total_words: 50,
        matched_indices: [2],
      },
    ]);
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    const events = record(engine);
    await engine.start(PASSAGE, "tracking");
    expect(mockZipformer.setExpected).toHaveBeenCalledWith(null);
    await feedAndStop(engine);
    expect(mockZipformer.correct).toHaveBeenCalledTimes(1);
    expect(mockZipformer.correct).toHaveBeenCalledWith("review_later");
    expect(types(events)).toEqual(["started", "uncertain", "position", "completed"]);
  });

  it("tolerates engine calls that return no messages", async () => {
    mockZipformer.reset.mockReturnValue(undefined as never);
    mockZipformer.stop.mockResolvedValue(undefined as never);
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    const events = record(engine);
    await engine.start(PASSAGE, "correction");
    await feedAndStop(engine);
    expect(types(events)).toEqual(["started", "completed"]);
  });

  it("ignores audio before start, and stop before start", async () => {
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    const events = record(engine);
    engine.feed(HALF_SECOND);
    await engine.stop();
    expect(mockZipformer.feed).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("fails once on a feed error, stops feeding, and skips the engine stop", async () => {
    mockZipformer.feed.mockRejectedValue(new Error("onnx exploded"));
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    const events = record(engine);
    await engine.start(PASSAGE, "correction");
    // Two chunks' worth: the first feed fails and the rest stays queued.
    engine.feed(new Float32Array(16_000));
    await new Promise((r) => setTimeout(r, 0));
    engine.feed(HALF_SECOND);
    await engine.stop();
    expect(types(events)).toEqual(["started", "failed", "completed"]);
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-feed" }) }),
    );
    expect(mockZipformer.stop).not.toHaveBeenCalled();
  });

  it("reports a stop error as a failure before completing", async () => {
    mockZipformer.stop.mockRejectedValue(new Error("stop failed"));
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    const events = record(engine);
    await engine.start(PASSAGE, "correction");
    await engine.stop();
    expect(types(events)).toEqual(["started", "failed", "completed"]);
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-stop" }) }),
    );
  });

  it("does not start a second drain while a feed is in flight", async () => {
    let release: (messages: Msg[]) => void = () => {};
    mockZipformer.feed.mockImplementationOnce(
      () =>
        new Promise<Msg[]>((resolve) => {
          release = resolve;
        }),
    );
    const engine = await createTilawaEngine("tilawa-zipformer", ASSETS, makePlatform());
    await engine.start(PASSAGE, "correction");
    engine.feed(HALF_SECOND);
    engine.feed(HALF_SECOND);
    expect(mockZipformer.feed).toHaveBeenCalledTimes(1);
    release([]);
    await engine.stop();
    // The queued audio is drained once the first feed returns.
    expect(mockZipformer.feed.mock.calls.length).toBeGreaterThan(1);
  });

  it("stops draining and feeding once disposed", async () => {
    let release: (messages: Msg[]) => void = () => {};
    mockZipformer.feed.mockImplementationOnce(
      () =>
        new Promise<Msg[]>((resolve) => {
          release = resolve;
        }),
    );
    const release2 = jest.fn(async () => undefined);
    const engine = await createTilawaEngine(
      "tilawa-zipformer",
      ASSETS,
      makePlatform({
        createSession: jest.fn(async () => ({
          run: jest.fn(),
          outputNames: [],
          release: release2,
        })),
      }),
    );
    await engine.start(PASSAGE, "correction");
    expect(engine.ready).toBe(true);
    engine.feed(new Float32Array(16_000));
    const stopping = engine.stop();
    await engine.dispose();
    expect(engine.ready).toBe(false);
    release([]);
    await stopping;
    engine.feed(HALF_SECOND);
    expect(mockZipformer.feed).toHaveBeenCalledTimes(1);
    expect(release2).toHaveBeenCalledTimes(1);
  });

  it("swallows a failing session release on dispose", async () => {
    const engine = await createTilawaEngine(
      "tilawa-zipformer",
      ASSETS,
      makePlatform({
        createSession: jest.fn(async () => ({
          run: jest.fn(),
          outputNames: [],
          release: jest.fn(async () => {
            throw new Error("already released");
          }),
        })),
      }),
    );
    await expect(engine.dispose()).resolves.toBeUndefined();
    expect(engine.ready).toBe(false);
  });
});

describe("createTilawaEngine (FastConformer)", () => {
  const fc = {
    feed: jest.fn(async (_samples: Float32Array): Promise<Msg[]> => []),
    stop: jest.fn(async (): Promise<Msg[]> => []),
    reset: jest.fn(),
  };
  const createRecognitionSession = jest.requireMock("@tilawa/core")
    .createRecognitionSession as jest.Mock;
  const QURAN = [{ surah: 1, ayah: 1, text_uthmani: "بِسْمِ  ٱللَّهِ" }, { surah: 1, ayah: 2 }, null];

  beforeEach(() => {
    for (const fn of Object.values(fc)) fn.mockClear();
    createRecognitionSession.mockReset().mockResolvedValue(fc);
  });

  it("builds a recognition session from the bundled vocab, CTC tokens and Qur'an text", async () => {
    const vocab = { "0": "a" };
    const tokens = [[1, 2]];
    const engine = await createTilawaEngine(
      "tilawa-fastconformer",
      {
        json: { "vocab.json": vocab, "quran_ctc_tokens.json": tokens, "quran.json": QURAN },
      },
      makePlatform(),
    );
    expect(createRecognitionSession).toHaveBeenCalledWith({
      engine: "fastconformer",
      runner: expect.objectContaining({ run: expect.any(Function) }),
      assets: { vocab, quranCtcTokens: tokens, quran: QURAN },
    });
    expect(engine.confirmsMismatches).toBe(false);
    expect(engine.engineWords(1, 1)).toEqual(["بِسْمِ", "ٱللَّهِ"]);
    expect(engine.engineWords(1, 2)).toEqual([]);
    expect(engine.engineWords(9, 9)).toEqual([]);
  });

  it("has no engine words without a Qur'an text list", async () => {
    const engine = await createTilawaEngine("tilawa-fastconformer", ASSETS, makePlatform());
    expect(engine.engineWords(1, 1)).toEqual([]);
  });

  it("resets, feeds and stops the recognition session", async () => {
    fc.feed.mockResolvedValueOnce([
      {
        type: "word_progress",
        surah: 1,
        ayah: 1,
        word_index: 0,
        total_words: 4,
        matched_indices: [0],
      },
    ]);
    const engine = await createTilawaEngine("tilawa-fastconformer", ASSETS, makePlatform());
    const events = record(engine);
    await engine.start(PASSAGE, "correction");
    expect(fc.reset).toHaveBeenCalledTimes(1);
    await feedAndStop(engine);
    expect(fc.feed).toHaveBeenCalled();
    expect(fc.stop).toHaveBeenCalledTimes(1);
    expect(types(events)).toEqual(["started", "position", "completed"]);
  });
});
