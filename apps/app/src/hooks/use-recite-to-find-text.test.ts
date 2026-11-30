import { act, renderHook } from "@testing-library/react-native";

import { useReciteCandidateArabic } from "@/hooks/use-recite-to-find-text";
import { deferred } from "@/test-support/async";

const TEXT: Record<string, string> = {
  "1:1": "fatiha-1",
  "1:2": "fatiha-2",
  "112:1": "ikhlas-1",
};

const mockLoadAyahArabic = jest.fn(
  async (surah: number, ayah: number) => TEXT[`${surah}:${ayah}`] ?? "",
);

jest.mock("@/lib/recite-to-find/ayah-text", () => ({
  loadAyahArabic: (surah: number, ayah: number) => mockLoadAyahArabic(surah, ayah),
}));

type Candidates = { surah: number; ayah: number }[];

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function setup(initial: Candidates) {
  return renderHook(
    ({ candidates }: { candidates: Candidates }) => useReciteCandidateArabic(candidates),
    { initialProps: { candidates: initial } },
  );
}

beforeEach(() => {
  mockLoadAyahArabic.mockClear();
});

describe("useReciteCandidateArabic", () => {
  it("returns an empty map and loads nothing without candidates", async () => {
    const { result } = await setup([]);
    await flush();
    expect(result.current).toEqual({});
    expect(mockLoadAyahArabic).not.toHaveBeenCalled();
  });

  it("loads the bundled Arabic for every candidate keyed by surah:ayah", async () => {
    const { result } = await setup([
      { surah: 1, ayah: 2 },
      { surah: 112, ayah: 1 },
      { surah: 2, ayah: 999 },
    ]);
    await flush();
    expect(result.current).toEqual({ "1:2": "fatiha-2", "112:1": "ikhlas-1", "2:999": "" });
    expect(mockLoadAyahArabic.mock.calls).toEqual([
      [1, 2],
      [112, 1],
      [2, 999],
    ]);
  });

  it("keeps the same map when the list shrinks to keys already loaded", async () => {
    const { result, rerender } = await setup([
      { surah: 1, ayah: 1 },
      { surah: 112, ayah: 1 },
    ]);
    await flush();
    const before = result.current;
    expect(before).toEqual({ "1:1": "fatiha-1", "112:1": "ikhlas-1" });

    await rerender({ candidates: [{ surah: 1, ayah: 1 }] });
    await flush();
    expect(result.current).toBe(before);
  });

  it("merges new candidates into the text already loaded", async () => {
    const { result, rerender } = await setup([{ surah: 1, ayah: 1 }]);
    await flush();
    await rerender({ candidates: [{ surah: 112, ayah: 1 }] });
    await flush();
    expect(result.current).toEqual({ "1:1": "fatiha-1", "112:1": "ikhlas-1" });
  });

  it("drops a load that finishes after the list changed", async () => {
    const gate = deferred<string>();
    mockLoadAyahArabic.mockImplementationOnce(() => gate.promise);
    const { result, rerender } = await setup([{ surah: 1, ayah: 1 }]);
    await rerender({ candidates: [{ surah: 112, ayah: 1 }] });
    await flush();
    expect(result.current).toEqual({ "112:1": "ikhlas-1" });

    gate.resolve("stale");
    await flush();
    expect(result.current).toEqual({ "112:1": "ikhlas-1" });
  });
});
