import {
  createFastConformerRunner,
  FASTCONFORMER_FRAME_MS,
  framesToMs,
  type OrtInferenceSession,
} from "./fastconformer-runner";

type Tensor = { type: string; data: unknown; dims: number[] };

function fakeOrt() {
  return {
    // `new Tensor(...)` returns the object the mock implementation returns.
    Tensor: jest.fn(
      (type: string, data: unknown, dims: number[]): Tensor => ({ type, data, dims }),
    ),
  };
}

function fakeSession(data: unknown, release?: jest.Mock) {
  return {
    outputNames: ["log_probs"],
    run: jest.fn(async (_feeds: Record<string, Tensor>) => ({
      log_probs: { dims: [1, 2, 3], data },
    })),
    ...(release && { release }),
  };
}

function runner(session: ReturnType<typeof fakeSession>, ort = fakeOrt()) {
  return createFastConformerRunner(ort as never, session as unknown as OrtInferenceSession);
}

describe("framesToMs", () => {
  it("maps encoder frames to milliseconds", () => {
    expect(framesToMs(0)).toBe(0);
    expect(framesToMs(5)).toBe(5 * FASTCONFORMER_FRAME_MS);
  });
});

describe("createFastConformerRunner", () => {
  it("feeds the audio and its length and returns Float32 log-probs as is", async () => {
    const data = new Float32Array(6).fill(-1);
    const session = fakeSession(data);
    const audio = new Float32Array([0.1, 0.2, 0.3]);
    const result = await runner(session).run(audio);

    const feeds = session.run.mock.calls[0]?.[0];
    expect(feeds?.audio_signal).toMatchObject({ type: "float32", data: audio, dims: [1, 3] });
    expect(feeds?.length).toMatchObject({ type: "int64", dims: [1] });
    expect(Array.from(feeds?.length.data as BigInt64Array)).toEqual([3n]);
    expect(result).toEqual({ logprobs: data, timeSteps: 2, vocabSize: 3 });
    expect(result.logprobs).toBe(data);
  });

  it("converts non-Float32 output data", async () => {
    const result = await runner(fakeSession([1, 2, 3, 4, 5, 6])).run(new Float32Array(1));
    expect(result.logprobs).toBeInstanceOf(Float32Array);
    expect(Array.from(result.logprobs)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("releases the session once and refuses runs afterwards", async () => {
    const release = jest.fn(async () => {});
    const r = runner(fakeSession(new Float32Array(6), release));
    await r.release();
    await r.release();
    expect(release).toHaveBeenCalledTimes(1);
    await expect(r.run(new Float32Array(1))).rejects.toThrow("runner released");
  });

  it("tolerates a session without release and a release that throws", async () => {
    await expect(runner(fakeSession(new Float32Array(6))).release()).resolves.toBeUndefined();
    const release = jest.fn(async () => {
      throw new Error("already released");
    });
    await expect(
      runner(fakeSession(new Float32Array(6), release)).release(),
    ).resolves.toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
