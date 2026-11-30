import { renderHook } from "@testing-library/react-native";

import { isReciteAlongAvailable } from "@/lib/recite-along/availability";

import { useReciteAlongAvailable, useTajweedDrillAvailable } from "./use-recite-along-available";

jest.mock("@/lib/recite-along/availability", () => ({ isReciteAlongAvailable: jest.fn() }));

const mockListener = { current: { status: "ready" } as { status: string } };
jest.mock("@/stores/quran-listener-store", () => ({
  useListenerState: () => mockListener.current,
}));

const mockEnsureLoaded = jest.fn();
const mockPronunciation = {
  current: { status: "ready", cached: null } as {
    status: string;
    cached: { reliable: string[] } | null;
  },
};
jest.mock("@/stores/quran-pronunciation-store", () => ({
  useEnsurePronunciationLoaded: () => mockEnsureLoaded(),
  usePronunciationState: () => mockPronunciation.current,
}));

const available = jest.mocked(isReciteAlongAvailable);

beforeEach(() => {
  jest.clearAllMocks();
  available.mockReturnValue(true);
  mockListener.current = { status: "ready" };
  mockPronunciation.current = { status: "ready", cached: null };
});

describe("useReciteAlongAvailable", () => {
  it.each([true, false])("passes the listener state through the gate (%s)", async (value) => {
    available.mockReturnValue(value);
    mockListener.current = { status: "unsupported" };
    const { result } = await renderHook(() => useReciteAlongAvailable());

    expect(result.current).toBe(value);
    expect(available).toHaveBeenCalledWith({ status: "unsupported" });
  });
});

describe("useTajweedDrillAvailable", () => {
  async function drillAvailable(lessonId: string | undefined) {
    const { result } = await renderHook(() => useTajweedDrillAvailable(lessonId));
    return result.current;
  }

  it("offers the drill for a lesson with a head before calibration is known", async () => {
    expect(await drillAvailable("qalqalah")).toBe(true);
    expect(mockEnsureLoaded).toHaveBeenCalled();
  });

  it("is unavailable without a lesson id", async () => {
    expect(await drillAvailable(undefined)).toBe(false);
  });

  it("is unavailable for a lesson that has no drill head", async () => {
    expect(await drillAvailable("madd")).toBe(false);
  });

  it("is unavailable when recite-along is not", async () => {
    available.mockReturnValue(false);
    expect(await drillAvailable("qalqalah")).toBe(false);
  });

  it("is unavailable when pronunciation checking is unavailable", async () => {
    mockPronunciation.current = { status: "unavailable", cached: null };
    expect(await drillAvailable("qalqalah")).toBe(false);
  });

  it("follows the cached calibration's reliable heads", async () => {
    mockPronunciation.current = { status: "ready", cached: { reliable: ["ghunna"] } };
    expect(await drillAvailable("ghunnah")).toBe(true);
    expect(await drillAvailable("qalqalah")).toBe(false);
  });
});
