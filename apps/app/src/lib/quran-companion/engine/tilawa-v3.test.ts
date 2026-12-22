import type { EngineEvent } from "@tilawa/core";

import { RECITATION_MODELS, TILAWA_V3_MODEL_ID } from "@/constants/recitation-models";

import recorded from "../__fixtures__/tilawa-v1-events.json";
import type { LoadedModelAssets } from "../model/types";
import type { CompanionEvent } from "../types";
import { CHUNK_MS, createTilawaV3Engine, TILAWA_V3_REFERENCE_FILE } from "./tilawa-v3";
import type { EnginePlatform, OrtNamespace } from "./types";

const mockCapture = jest.fn();
jest.mock("@/lib/sentry", () => ({
  captureAppException: (...args: unknown[]) => mockCapture(...args),
}));

// `@tilawa/core` 2.x is ESM-only (and needs the real model): a virtual mock stands
// in for its runtime-neutral entry. `createTilawa` is there only to prove the
// adapter never calls it (it downloads from tilawa.dev and sends telemetry).
type Listener = (event: EngineEvent) => void;
type FakeSession = {
  kind: "memorization" | "free";
  args: unknown;
  pushed: { samples: number; sampleRate: number }[];
  /** Events the session sends: one per push, the rest on `end()`. */
  script: EngineEvent[];
  ended: boolean;
  disposed: boolean;
  listeners: Set<Listener>;
};

const mockState = {
  sessions: [] as FakeSession[],
  script: [] as EngineEvent[],
  pushError: null as Error | null,
  endError: null as Error | null,
};

jest.mock(
  "@tilawa/core",
  () => {
    const PIN = jest
      .requireActual("@/constants/recitation-models")
      .RECITATION_MODELS["tilawa-zipformer"].files.find(
        (f: { kind: string }) => f.kind === "model",
      ).sha256;
    const makeSession = (kind: FakeSession["kind"], args: unknown) => {
      const s: FakeSession = {
        kind,
        args,
        pushed: [],
        script: [...mockState.script],
        ended: false,
        disposed: false,
        listeners: new Set(),
      };
      const send = (e: EngineEvent) => {
        for (const l of s.listeners) l(e);
      };
      mockState.sessions.push(s);
      return {
        subscribe(listener: Listener) {
          s.listeners.add(listener);
          return () => s.listeners.delete(listener);
        },
        async pushAudio(chunk: Float32Array, sampleRate: number) {
          await Promise.resolve();
          if (mockState.pushError) throw mockState.pushError;
          s.pushed.push({ samples: chunk.length, sampleRate });
          const next = s.script.shift();
          if (next) send(next);
        },
        async end() {
          if (mockState.endError) throw mockState.endError;
          s.ended = true;
          for (const e of s.script.splice(0)) send(e);
        },
        dispose() {
          s.disposed = true;
        },
      };
    };
    return {
      MODEL_REGISTRY: {
        tiers: [
          {
            id: "tilawa-v3-lite-c16-l256-int8",
            tier: "lite",
            version: 1,
            sha256: PIN,
            manifest: { sha256: PIN },
            supported: ["wrong_word", "omitted_word"],
          },
        ],
      },
      loadReferenceIndex: jest.fn((asset: unknown) => ({ asset })),
      createEngine: jest.fn(() => ({
        startMemorization: (args: unknown) => makeSession("memorization", args),
        startFreeRecitation: (args: unknown) => makeSession("free", args),
      })),
      ayahsRecited: jest.fn(() => [
        { surah: 1, ayah: 1 },
        { surah: 1, ayah: 7 },
      ]),
      createTilawa: jest.fn(),
    };
  },
  { virtual: true },
);

const core = jest.requireMock("@tilawa/core") as {
  MODEL_REGISTRY: { tiers: { sha256: string; manifest: { sha256: string } }[] };
  createEngine: jest.Mock;
  loadReferenceIndex: jest.Mock;
  ayahsRecited: jest.Mock;
  createTilawa: jest.Mock;
};

type FixtureName = Exclude<keyof typeof recorded, "source">;
const events = (name: FixtureName) => recorded[name] as unknown as EngineEvent[];

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i + 1}`);
const REFERENCE = {
  ayahs: [
    { s: 1, a: 1, w: words(4) },
    { s: 1, a: 2, w: words(4) },
    { s: 1, a: 3, w: words(2) },
    { s: 1, a: 4, w: words(3) },
    { s: 1, a: 5, w: words(4) },
    { s: 1, a: 6, w: words(3) },
    { s: 1, a: 7, w: words(9) },
    { s: 24, a: 35, w: words(48) },
    { s: 3, a: 8, w: words(15) },
    { s: 99, a: 1 },
  ],
};
const ASSETS: LoadedModelAssets = { json: { [TILAWA_V3_REFERENCE_FILE]: REFERENCE } };

/** One second of 16 kHz audio: six whole 160 ms chunks, 640 samples flushed on stop. */
const ONE_SECOND = new Float32Array(16_000);
const CHUNK = (16_000 * CHUNK_MS) / 1000;

function makePlatform(overrides: Partial<EnginePlatform> = {}) {
  const tensors: unknown[][] = [];
  const ort = {
    Tensor: class {
      constructor(...args: unknown[]) {
        tensors.push(args);
      }
    },
    InferenceSession: { create: jest.fn() },
  } as unknown as OrtNamespace;
  const release = jest.fn(async () => {});
  const run = jest.fn(async () => ({
    logits: { type: "float32", data: new Float32Array([0.5]), dims: [1, 1] },
    cached_len: { type: "int64", data: new BigInt64Array([2n]), dims: [1] },
  }));
  const platform: EnginePlatform = {
    loadOrt: jest.fn(async () => ort),
    createSession: jest.fn(async () => ({ run, outputNames: ["logits"], release })),
    ...overrides,
  };
  return { platform, release, run, tensors };
}

type Engine = Awaited<ReturnType<typeof createTilawaV3Engine>>;

function record(engine: Engine): CompanionEvent[] {
  const out: CompanionEvent[] = [];
  engine.subscribe((e) => out.push(e));
  return out;
}

async function practise(engine: Engine, surah: number, ayah: number) {
  await engine.start({ surah, ayahStart: ayah, ayahEnd: ayah }, "tracking");
  engine.feed(ONE_SECOND);
  await engine.idle();
  await engine.stop();
}

const latest = () => mockState.sessions.at(-1) as FakeSession;
const PIN = RECITATION_MODELS["tilawa-zipformer"].files.find((f) => f.kind === "model")?.sha256;
const FIRM = RECITATION_MODELS["tilawa-zipformer"].confirmedMismatchEnabled;

beforeEach(() => {
  mockCapture.mockClear();
  core.createEngine.mockClear();
  core.ayahsRecited.mockClear();
  mockState.sessions = [];
  mockState.script = [];
  mockState.pushError = null;
  mockState.endError = null;
});

afterEach(() => {
  // Never the telemetry-sending, downloading entry point.
  expect(core.createTilawa).not.toHaveBeenCalled();
});

describe("createTilawaV3Engine init", () => {
  it("builds the engine from the pinned registry tier, the loaded reference and the app's session", async () => {
    const { platform, run, tensors } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    expect(engine).toMatchObject({ id: "tilawa-zipformer", ready: true, confirmsMismatches: FIRM });
    expect(core.loadReferenceIndex).toHaveBeenCalledWith(REFERENCE);
    const [{ reference, model, info }] = core.createEngine.mock.calls[0] as [
      {
        reference: unknown;
        model: {
          manifest: unknown;
          supported: unknown;
          backend: {
            name: string;
            run: (feeds: Record<string, unknown>) => Promise<unknown>;
            release: () => Promise<void>;
          };
        };
        info: unknown;
      },
    ];
    expect(reference).toEqual({ asset: REFERENCE });
    expect(model.manifest).toEqual({ sha256: PIN });
    expect(model.supported).toEqual(["wrong_word", "omitted_word"]);
    expect(info).toEqual({ tier: "lite", modelRelease: 1, modelSha256: PIN });
    expect(model.backend.name).toBe("onnxruntime");
    expect(engine.engineWords(1, 2)).toEqual(words(4));
    expect(engine.engineWords(99, 1)).toEqual([]);

    // The backend runs on the app's ORT session and converts tensors both ways.
    const out = await model.backend.run({
      x: { type: "float32", data: new Float32Array(2), dims: [1, 2] },
    });
    expect(tensors).toEqual([["float32", new Float32Array(2), [1, 2]]]);
    expect(run).toHaveBeenCalledWith({ x: expect.any(Object) });
    expect(out).toEqual({
      logits: { type: "float32", data: new Float32Array([0.5]), dims: [1, 1] },
      cached_len: { type: "int64", data: new BigInt64Array([2n]), dims: [1] },
    });
    await expect(model.backend.release()).resolves.toBeUndefined();
  });

  it("refuses a @tilawa/core build whose tier is not the pinned model, giving the session back", async () => {
    const tier = core.MODEL_REGISTRY.tiers[0] as { sha256: string };
    const real = tier.sha256;
    tier.sha256 = "0".repeat(64);
    const { platform, release } = makePlatform();
    try {
      await expect(createTilawaV3Engine(ASSETS, platform)).rejects.toMatchObject({
        code: "engine-init-failed",
      });
    } finally {
      tier.sha256 = real;
    }
    expect(release).toHaveBeenCalledTimes(1);
    expect(core.createEngine).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-init" }) }),
    );
  });

  it("needs the reference file the store loads", async () => {
    const { platform, release } = makePlatform();
    await expect(createTilawaV3Engine({ json: {} }, platform)).rejects.toMatchObject({
      code: "model-missing",
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("classifies ORT failures before any engine work", async () => {
    const { platform } = makePlatform({
      loadOrt: jest.fn(async () => {
        throw new Error("WebAssembly not supported");
      }),
    });
    await expect(createTilawaV3Engine(ASSETS, platform)).rejects.toMatchObject({
      code: "runtime-unsupported",
    });
    expect(core.createEngine).not.toHaveBeenCalled();
  });
});

describe("createTilawaV3Engine practice takes", () => {
  it("runs one memorization session per take over its ayah, in 160 ms chunks at 16 kHz", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    mockState.script = events("takeCorrect_1_2");
    const out = record(engine);
    await practise(engine, 1, 2);

    const session = latest();
    expect(session).toMatchObject({
      kind: "memorization",
      args: { surah: 1, fromAyah: 2, toAyah: 2 },
      ended: true,
      disposed: true,
    });
    expect(session.pushed).toEqual([
      ...Array.from({ length: 6 }, () => ({ samples: CHUNK, sampleRate: 16_000 })),
      { samples: 16_000 - 6 * CHUNK, sampleRate: 16_000 },
    ]);
    expect(out[0]).toEqual({ type: "started" });
    expect(out.at(-1)).toEqual({ type: "completed" });
    const verdicts = out.flatMap((e) => (e.type === "verdicts" ? e.words : []));
    expect(new Set(verdicts.map((w) => w.verdict))).toEqual(new Set(["heard"]));
    expect(out.filter((e) => e.type === "position").at(-1)).toMatchObject({
      surah: 1,
      ayah: 2,
      engineWord: 3,
      totalWords: 4,
    });
  });

  it("shows a cut word as not said only when this build's D11 proof allows it", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    mockState.script = events("takeWordCut_24_35_w12");
    const out = record(engine);
    await practise(engine, 24, 35);
    const last = new Map<number, string>();
    for (const e of out)
      if (e.type === "verdicts") for (const w of e.words) last.set(w.engineWord, w.verdict);
    expect(last.get(11)).toBe(FIRM ? "skipped" : "unsure");
    expect([...last.values()].filter((v) => v === "heard")).toHaveLength(47);
  });

  it("a new take closes the previous session and drops its queued audio", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    await engine.start({ surah: 1, ayahStart: 2, ayahEnd: 2 }, "tracking");
    engine.feed(new Float32Array(CHUNK / 2));
    const first = latest();
    await engine.start({ surah: 3, ayahStart: 8, ayahEnd: 8 }, "tracking");
    expect(first.disposed).toBe(true);
    await engine.stop();
    expect(latest().args).toEqual({ surah: 3, fromAyah: 8, toAyah: 8 });
    expect(latest().pushed).toEqual([]);
  });

  it("rejects an ayah the reference does not have", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    await expect(
      engine.start({ surah: 99, ayahStart: 1, ayahEnd: 1 }, "tracking"),
    ).rejects.toMatchObject({
      code: "engine-runtime",
    });
    expect(mockState.sessions).toEqual([]);
  });

  it("ignores audio outside a take", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    engine.feed(ONE_SECOND);
    await engine.stop();
    await engine.start({ surah: 1, ayahStart: 2, ayahEnd: 2 }, "tracking");
    await engine.stop();
    expect(latest().pushed).toEqual([]);
  });
});

describe("createTilawaV3Engine free recitation", () => {
  it("maps a free session to verse events and ends with the recited sequence", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform, { freeRecitation: true });
    expect(engine.confirmsMismatches).toBe(false);
    const script = events("freeFatiha");
    mockState.script = script;
    const out = record(engine);
    await practise(engine, 1, 1);

    expect(latest().kind).toBe("free");
    expect(core.ayahsRecited).toHaveBeenCalledWith(script);
    expect(out.some((e) => e.type === "verseCandidates")).toBe(true);
    expect(
      out.filter((e) => e.type === "verseMatch").map((e) => e.type === "verseMatch" && e.ayah),
    ).toEqual([2, 3, 4, 5, 6, 7]);
    const sequence = out.find((e) => e.type === "verseSequence");
    expect(sequence).toEqual({
      type: "verseSequence",
      verses: [
        { surah: 1, ayah: 1, confidence: 0 },
        { surah: 1, ayah: 7, confidence: expect.any(Number) },
      ],
    });
    expect(out.at(-1)).toEqual({ type: "completed" });
  });
});

describe("createTilawaV3Engine failures and teardown", () => {
  it("a feed error fails the take once and stops feeding", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    const out = record(engine);
    mockState.pushError = new Error("ORT run failed");
    await engine.start({ surah: 1, ayahStart: 2, ayahEnd: 2 }, "tracking");
    engine.feed(ONE_SECOND);
    await engine.idle();
    engine.feed(ONE_SECOND);
    await engine.stop();
    expect(out.filter((e) => e.type === "failed")).toEqual([
      { type: "failed", code: "engine-runtime" },
    ]);
    expect(latest().ended).toBe(false);
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-feed" }) }),
    );
    expect(out.at(-1)).toEqual({ type: "completed" });
  });

  it("an end error fails the take and still completes", async () => {
    const { platform } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    const out = record(engine);
    mockState.endError = new Error("end failed");
    await practise(engine, 1, 2);
    expect(out.slice(-2)).toEqual([
      { type: "failed", code: "engine-runtime" },
      { type: "completed" },
    ]);
    expect(mockCapture).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ phase: "engine-stop" }) }),
    );
  });

  it("dispose closes the session, gives the lease back once and silences listeners", async () => {
    const { platform, release } = makePlatform();
    const engine = await createTilawaV3Engine(ASSETS, platform);
    const out = record(engine);
    await engine.start({ surah: 1, ayahStart: 2, ayahEnd: 2 }, "tracking");
    const session = latest();
    const [listener] = session.listeners;
    await engine.dispose();
    expect(engine.ready).toBe(false);
    expect(session.disposed).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
    engine.feed(ONE_SECOND);
    expect(session.listeners.size).toBe(0);
    listener?.(events("takeCorrect_1_2")[1] as EngineEvent);
    expect(out).toEqual([{ type: "started" }]);
  });

  it("dispose tolerates a lease that was already given back", async () => {
    const release = jest.fn(async () => {
      throw new Error("released");
    });
    const { platform } = makePlatform({
      createSession: jest.fn(async () => ({ run: jest.fn(), outputNames: [], release })),
    });
    const engine = await createTilawaV3Engine(ASSETS, platform);
    await expect(engine.dispose()).resolves.toBeUndefined();
  });
});

it("uses the tier the catalog pins", () => {
  expect(TILAWA_V3_MODEL_ID).toBe("tilawa-v3-lite-c16-l256-int8");
  expect(core.MODEL_REGISTRY.tiers[0]?.manifest.sha256).toBe(PIN);
});
