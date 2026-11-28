import { act, renderHook } from "@testing-library/react-native";

import type { ContentCorpus } from "@/lib/content-loaders";
import { deferred } from "@/test-support/async";

import { useContentCorpus } from "./use-content-corpus";

describe("useContentCorpus", () => {
  it("returns a warm corpus on the first render without loading", async () => {
    const items = [{ id: "a" }];
    const corpus: ContentCorpus<{ id: string }> = { load: jest.fn(), peek: () => items };
    const { result } = await renderHook(() => useContentCorpus(corpus));
    expect(result.current).toMatchObject({ items, ready: true, failed: false });
    expect(corpus.load).not.toHaveBeenCalled();
  });

  it("loads a cold corpus once and reports ready", async () => {
    const pending = deferred<{ id: string }[]>();
    const corpus: ContentCorpus<{ id: string }> = {
      load: jest.fn(() => pending.promise),
      peek: () => undefined,
    };
    const { result } = await renderHook(() => useContentCorpus(corpus));
    expect(result.current).toMatchObject({ items: [], ready: false, failed: false });

    await act(async () => pending.resolve([{ id: "b" }]));
    expect(result.current).toMatchObject({ items: [{ id: "b" }], ready: true, failed: false });
    expect(corpus.load).toHaveBeenCalledTimes(1);
  });

  it("settles with an empty corpus when the load fails (no endless loading)", async () => {
    const pending = deferred<{ id: string }[]>();
    const corpus: ContentCorpus<{ id: string }> = {
      load: jest.fn(() => pending.promise),
      peek: () => undefined,
    };
    const { result } = await renderHook(() => useContentCorpus(corpus));
    expect(result.current.ready).toBe(false);

    const failure = new Error("chunk failed");
    await act(async () => pending.reject(failure));
    expect(result.current).toMatchObject({ items: [], ready: true, failed: true, error: failure });
  });

  it("retries a failed load", async () => {
    const load = jest
      .fn<Promise<{ id: string }[]>, []>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce([{ id: "c" }]);
    const corpus: ContentCorpus<{ id: string }> = { load, peek: () => undefined };
    const { result } = await renderHook(() => useContentCorpus(corpus));
    await act(async () => {});
    expect(result.current.failed).toBe(true);

    await act(async () => result.current.retry());
    expect(result.current).toMatchObject({ items: [{ id: "c" }], ready: true, failed: false });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
