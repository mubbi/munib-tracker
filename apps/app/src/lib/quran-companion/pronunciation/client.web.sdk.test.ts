import { createPronunciationClient } from "./client.web";
import { QuranLabError } from "./types";

// With the hosted SDK wrapper stubbed (the real one loads Quran Lab's remote
// loader), so the client's wiring around it can be exercised.
const mockSession = {
  finish: jest.fn(),
  cancel: jest.fn() as jest.Mock | undefined,
};
const mockModel = {
  version: "4.1.0",
  build: "b42",
  defaultContext: "ctx",
  calibration: { json: { scale: 1 } } as { json: unknown } | undefined,
  listen: jest.fn(),
};
const mockClient = {
  prefetch: jest.fn(),
  model: jest.fn(),
  diagnose: jest.fn(),
  removeModels: jest.fn(),
  storage: jest.fn(),
  close: jest.fn(),
  sharing: {
    isAvailable: true,
    isOn: false,
    recoveryCode: "RC-1",
    setOn: jest.fn(),
    delete: jest.fn(),
  },
};
const mockCreate = jest.fn();
jest.mock(
  "@quran-lab/tajweedformer",
  () => ({ TajweedClient: { create: (...args: unknown[]) => mockCreate(...args) } }),
  { virtual: true },
);
jest.mock("@/lib/app/resolve-app-version", () => ({ resolveAppVersion: () => "2.3.4" }));

const g = globalThis as Record<string, unknown>;
const KEY = "EXPO_PUBLIC_QURANLAB_KEY_WEB";
const BUILD = "EXPO_PUBLIC_APP_BUILD";

beforeEach(() => {
  process.env[KEY] = "web-key";
  g.window = { isSecureContext: true };
  g.AudioWorkletNode = class {};
  mockCreate.mockReset().mockResolvedValue(mockClient);
  for (const fn of [
    mockClient.prefetch,
    mockClient.diagnose,
    mockClient.removeModels,
    mockClient.storage,
    mockClient.close,
    mockClient.sharing.setOn,
    mockClient.sharing.delete,
    mockModel.listen,
    mockSession.finish,
  ]) {
    fn.mockReset().mockResolvedValue(undefined);
  }
  mockClient.model.mockReset().mockResolvedValue(mockModel);
  mockModel.listen.mockResolvedValue(mockSession);
  mockModel.calibration = { json: { scale: 1 } };
  mockSession.cancel = jest.fn().mockResolvedValue(undefined);
});

afterEach(() => {
  delete process.env[KEY];
  delete process.env[BUILD];
  delete g.window;
  delete g.AudioWorkletNode;
});

describe("pronunciation client (web) with the SDK", () => {
  it("creates the SDK client once with the key, app version and trimmed build", async () => {
    process.env[BUILD] = " 77 ";
    const client = createPronunciationClient();
    await client.configure();
    await client.configure();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith({
      key: "web-key",
      appVersion: "2.3.4",
      appBuild: "77",
    });
  });

  it("sends the app version as the build when no build is configured", async () => {
    await createPronunciationClient().configure();
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ appBuild: "2.3.4" }));
  });

  it("maps an SDK creation failure to its Quran Lab code", async () => {
    mockCreate.mockRejectedValue(Object.assign(new Error("bad key"), { code: "invalid_key" }));
    await expect(createPronunciationClient().configure()).rejects.toMatchObject({
      code: "invalid_key",
      message: "bad key",
    });
  });

  it("reports download progress while prefetching", async () => {
    mockClient.prefetch.mockImplementation(async ({ onProgress }) => {
      onProgress({ bytesDone: 5, bytesTotal: 10 });
    });
    const onProgress = jest.fn();
    await createPronunciationClient().prefetch(onProgress);
    expect(onProgress).toHaveBeenCalledWith(5, 10);
  });

  it("opens the model once and exposes its version, context and calibration", async () => {
    const client = createPronunciationClient();
    await expect(client.openModel()).resolves.toEqual({
      version: "4.1.0",
      build: "b42",
      defaultContext: "ctx",
      calibration: { scale: 1 },
    });
    await client.openModel();
    expect(mockClient.model).toHaveBeenCalledTimes(1);
  });

  it("reports no calibration when the model has none", async () => {
    mockModel.calibration = undefined;
    await expect(createPronunciationClient().openModel()).resolves.toMatchObject({
      calibration: null,
    });
  });

  it("warms the model before a take and swallows warm-up failures", async () => {
    const client = createPronunciationClient();
    await client.prepareTake();
    expect(mockClient.model).toHaveBeenCalledTimes(1);

    mockClient.model.mockRejectedValueOnce(new Error("lease"));
    const other = createPronunciationClient();
    await expect(other.prepareTake()).resolves.toBeUndefined();
  });

  it("skips warm-up when unavailable", async () => {
    delete process.env[KEY];
    await createPronunciationClient().prepareTake();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("diagnoses only once the SDK client exists, and swallows diagnose errors", async () => {
    const client = createPronunciationClient();
    await expect(client.diagnose()).resolves.toBeNull();
    await client.configure();
    mockClient.diagnose.mockResolvedValueOnce({ ok: true });
    await expect(client.diagnose()).resolves.toBe(JSON.stringify({ ok: true }, null, 2));
    mockClient.diagnose.mockRejectedValueOnce(new Error("frame gone"));
    await expect(client.diagnose()).resolves.toBeNull();
  });

  it("runs a take: speech chunks, ended events, and the head values", async () => {
    const client = createPronunciationClient();
    const onSpeech = jest.fn();
    const onEnded = jest.fn();
    await client.startTake(["tajweed"], onSpeech, onEnded);
    const listen = mockModel.listen.mock.calls[0][0];
    expect(listen).toMatchObject({ heads: ["tajweed"], endOnSilenceMs: 1500 });

    listen.onChunk({ speech: false });
    listen.onChunk({ speech: true });
    listen.onEvent({ type: "progress" });
    listen.onEvent({ type: "ended", reason: "hidden" });
    listen.onEvent({ type: "ended", reason: "silence" });
    expect(onSpeech.mock.calls).toEqual([[false], [true]]);
    expect(onEnded.mock.calls).toEqual([["background"], ["silence"]]);

    const head = { name: "tajweed", frames: 2, classes: 3, values: new Float32Array(6) };
    mockSession.finish.mockResolvedValueOnce({
      names: ["tajweed", "missing"],
      get: (name: string) => (name === "tajweed" ? head : null),
    });
    await expect(client.finishTake()).resolves.toEqual({ heads: [head], heardSpeech: true });
    // The session is consumed.
    await expect(client.finishTake()).rejects.toMatchObject({ code: "cancelled" });
  });

  it("reports no speech for a silent take", async () => {
    const client = createPronunciationClient();
    await client.startTake([], jest.fn(), jest.fn());
    mockModel.listen.mock.calls[0][0].onChunk({ speech: false });
    mockSession.finish.mockResolvedValueOnce({ names: [], get: () => null });
    await expect(client.finishTake()).resolves.toEqual({ heads: [], heardSpeech: false });
  });

  it("cancels a running take before starting another, even without a cancel method", async () => {
    const client = createPronunciationClient();
    await client.startTake([], jest.fn(), jest.fn());
    const firstCancel = mockSession.cancel;
    await client.startTake([], jest.fn(), jest.fn());
    expect(firstCancel).toHaveBeenCalledTimes(1);

    mockSession.cancel = undefined;
    await expect(client.startTake([], jest.fn(), jest.fn())).resolves.toBeUndefined();
    expect(mockModel.listen).toHaveBeenCalledTimes(3);
  });

  it("wraps a listen failure in a Quran Lab error", async () => {
    mockModel.listen.mockRejectedValueOnce(
      Object.assign(new Error("lease expired"), { code: "server_rejected" }),
    );
    const take = createPronunciationClient().startTake([], jest.fn(), jest.fn());
    await expect(take).rejects.toBeInstanceOf(QuranLabError);
    await expect(take).rejects.toMatchObject({ code: "server_rejected", message: "lease expired" });
  });

  it("swallows a failing cancel and drops the take", async () => {
    const client = createPronunciationClient();
    await client.startTake([], jest.fn(), jest.fn());
    mockSession.cancel?.mockRejectedValueOnce(new Error("ended"));
    await expect(client.cancelTake()).resolves.toBeUndefined();
    await expect(client.finishTake()).rejects.toMatchObject({ code: "cancelled" });
  });

  it("forgets the model after removing models", async () => {
    const client = createPronunciationClient();
    await client.openModel();
    await client.removeModels();
    expect(mockClient.removeModels).toHaveBeenCalledTimes(1);
    await client.openModel();
    expect(mockClient.model).toHaveBeenCalledTimes(2);
  });

  it("sums stored model bytes, counting unknown sizes as zero", async () => {
    mockClient.storage.mockResolvedValueOnce({ models: [{ bytes: 100 }, {}, { bytes: 50 }] });
    await expect(createPronunciationClient().storageBytes()).resolves.toBe(150);
  });

  it("reads and updates the sharing state", async () => {
    const client = createPronunciationClient();
    await expect(client.sharingState()).resolves.toEqual({
      isAvailable: true,
      isOn: false,
      recoveryCode: "RC-1",
    });
    await client.setSharingOn(true);
    expect(mockClient.sharing.setOn).toHaveBeenCalledWith(true);
    await expect(client.deleteShared()).resolves.toBe(true);
    expect(mockClient.sharing.delete).toHaveBeenCalledTimes(1);
  });

  it("closes the take and the SDK client, then starts fresh", async () => {
    const client = createPronunciationClient();
    await client.startTake([], jest.fn(), jest.fn());
    const cancel = mockSession.cancel;
    await client.close();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(mockClient.close).toHaveBeenCalledTimes(1);
    await expect(client.diagnose()).resolves.toBeNull();
    await client.configure();
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("still resets when closing the SDK client fails", async () => {
    const client = createPronunciationClient();
    await client.configure();
    mockClient.close.mockRejectedValueOnce(new Error("closing"));
    await expect(client.close()).resolves.toBeUndefined();
    await expect(client.diagnose()).resolves.toBeNull();
  });
});
