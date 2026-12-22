import type { OrtNamespace } from "@/lib/quran-companion/engine/types";

import { FASTCONFORMER_VOCAB_SIZE, type OrtInferenceSession } from "./fastconformer-runner";
import { WARM_UP_SAMPLES, warmUpKind, warmUpSpeechSession } from "./warm-up";

// `@tilawa/core` only exposes an ESM `import` condition; a virtual mock stands in
// with the pinned v3 tier's manifest shape (a window of fbank frames + cache states).
jest.mock(
  "@tilawa/core",
  () => ({
    MODEL_REGISTRY: {
      tiers: [
        {
          id: "tilawa-v3-full-c16-l256-int8",
          manifest: { window: 1, fbank: { mels: 1 }, states: [] },
        },
        {
          id: "tilawa-v3-lite-c16-l256-int8",
          manifest: {
            window: 45,
            fbank: { mels: 80 },
            states: [
              { name: "cached_key_0", shape: [256, 1, 128], dtype: "float32" },
              { name: "cached_len_0", shape: [1], dtype: "int64" },
            ],
          },
        },
      ],
    },
  }),
  { virtual: true },
);

class FakeTensor {
  constructor(
    readonly type: string,
    readonly data: unknown,
    readonly dims: readonly number[],
  ) {}
}
const ort = { Tensor: FakeTensor } as unknown as Pick<OrtNamespace, "Tensor">;

function session(inputNames: string[] | undefined, run?: jest.Mock): OrtInferenceSession {
  return {
    inputNames,
    outputNames: ["log_probs"],
    run:
      run ??
      jest.fn(async () => ({
        log_probs: {
          data: new Float32Array(FASTCONFORMER_VOCAB_SIZE),
          dims: [1, 1, FASTCONFORMER_VOCAB_SIZE],
        },
      })),
    release: jest.fn(async () => {}),
  } as unknown as OrtInferenceSession;
}

describe("speech session warm-up", () => {
  it("picks the feed from the graph's input names", () => {
    expect(warmUpKind({ inputNames: ["audio_signal", "length"] })).toBe("fastconformer");
    expect(warmUpKind({ inputNames: ["x", "cached_key_0", "processed_lens"] })).toBe("zipformer");
    expect(warmUpKind({ inputNames: ["input"] })).toBeNull();
    expect(warmUpKind({})).toBeNull();
  });

  it("runs half a second of silence through the FastConformer feed without releasing", async () => {
    const s = session(["audio_signal", "length"]);
    await expect(warmUpSpeechSession(ort, s)).resolves.toBe("fastconformer");
    const feeds = (s.run as jest.Mock).mock.calls[0][0] as Record<string, FakeTensor>;
    expect(feeds.audio_signal.dims).toEqual([1, WARM_UP_SAMPLES]);
    expect(Array.from(feeds.length.data as BigInt64Array)).toEqual([BigInt(WARM_UP_SAMPLES)]);
    expect(s.release).not.toHaveBeenCalled();
  });

  it("runs one window of zero frames with zero cache states through the Zipformer graph", async () => {
    const run = jest.fn(async () => ({}));
    const s = session(["x", "cached_key_0", "cached_len_0"], run);
    await expect(warmUpSpeechSession(ort, s)).resolves.toBe("zipformer");
    const feeds = run.mock.calls[0]?.[0] as unknown as Record<string, FakeTensor>;
    expect(Object.keys(feeds)).toEqual(["x", "cached_key_0", "cached_len_0"]);
    expect(feeds.x).toEqual(new FakeTensor("float32", new Float32Array(45 * 80), [1, 45, 80]));
    expect(feeds.cached_key_0).toEqual(
      new FakeTensor("float32", new Float32Array(256 * 128), [256, 1, 128]),
    );
    expect(feeds.cached_len_0).toEqual(new FakeTensor("int64", new BigInt64Array(1), [1]));
    expect(s.release).not.toHaveBeenCalled();
  });

  it("never throws into the caller", async () => {
    const failing = session(
      ["audio_signal", "length"],
      jest.fn(async () => {
        throw new Error("oom");
      }),
    );
    await expect(warmUpSpeechSession(ort, failing)).resolves.toBeNull();
    await expect(warmUpSpeechSession(ort, session(undefined))).resolves.toBeNull();
  });
});
