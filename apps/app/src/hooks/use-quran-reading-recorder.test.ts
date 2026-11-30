import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";

import { READING_FLUSH_INTERVAL_MS } from "@/lib/quran-reading-session";
import { quranReadingLogStore } from "@/stores/quran-reading-log-store";
import { captureAppStateListener } from "@/test-support/app-state";

import { useQuranReadingRecorder } from "./use-quran-reading-recorder";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const appState = captureAppStateListener();
const originalRecord = quranReadingLogStore.getState().record;
const mockRecord = jest.fn(async (_date: string, _delta: unknown) => undefined);

// react-native's Jest preset stubs `AppState.currentState` with a mock function.
const originalCurrentState = AppState.currentState;
function setCurrentState(state: string) {
  Object.defineProperty(AppState, "currentState", { configurable: true, value: state });
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 2, 10, 10, 0, 0) });
  mockRecord.mockReset();
  mockRecord.mockResolvedValue(undefined);
  quranReadingLogStore.setState({ record: mockRecord });
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(() => {
  Object.defineProperty(AppState, "currentState", {
    configurable: true,
    value: originalCurrentState,
  });
  quranReadingLogStore.setState({ record: originalRecord });
});

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe("useQuranReadingRecorder", () => {
  it("returns a stable session across renders", async () => {
    setCurrentState("active");
    const { result, rerender } = await renderHook(() => useQuranReadingRecorder());
    const first = result.current;
    await rerender({});

    expect(result.current).toBe(first);
  });

  it("records reading on the heartbeat while focused and in the foreground", async () => {
    setCurrentState("active");
    const { result } = await renderHook(() => useQuranReadingRecorder());

    result.current.notePage(5);
    await advance(READING_FLUSH_INTERVAL_MS);

    expect(mockRecord).toHaveBeenCalledWith("2026-03-10", { seconds: 30, ayahs: 0, pages: 1 });
  });

  it("swallows a failed log write", async () => {
    setCurrentState("active");
    mockRecord.mockRejectedValue(new Error("disk full"));
    const { result } = await renderHook(() => useQuranReadingRecorder());

    result.current.noteAyahRange(1, 1, 3);
    await advance(READING_FLUSH_INTERVAL_MS);

    expect(mockRecord).toHaveBeenCalledWith("2026-03-10", { seconds: 30, ayahs: 3, pages: 0 });
  });

  it("does not count time while the app starts in the background", async () => {
    setCurrentState("background");
    const { result } = await renderHook(() => useQuranReadingRecorder());

    result.current.notePage(1);
    await advance(READING_FLUSH_INTERVAL_MS * 2);

    expect(result.current.qualified).toBe(false);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("pauses on background and resumes on foreground", async () => {
    setCurrentState("background");
    const { result } = await renderHook(() => useQuranReadingRecorder());

    await act(async () => appState.emit("active"));
    result.current.notePage(2);
    await advance(20_000);
    await act(async () => appState.emit("background"));
    // Background time never counts.
    await advance(60_000);
    expect(result.current.qualified).toBe(false);

    await act(async () => appState.emit("active"));
    result.current.notePage(3);
    await advance(10_000);

    expect(result.current.qualified).toBe(true);
    expect(mockRecord).toHaveBeenCalledWith("2026-03-10", { seconds: 30, ayahs: 0, pages: 2 });
  });

  it("flushes pending reading and stops listening on unmount", async () => {
    setCurrentState("active");
    const { result, unmount } = await renderHook(() => useQuranReadingRecorder());

    result.current.notePage(7);
    await advance(READING_FLUSH_INTERVAL_MS);
    expect(mockRecord).toHaveBeenCalledTimes(1);

    result.current.notePage(8);
    await advance(5_000);
    await unmount();

    expect(mockRecord).toHaveBeenLastCalledWith("2026-03-10", { seconds: 5, ayahs: 0, pages: 1 });
    expect(appState.isArmed()).toBe(false);

    await advance(READING_FLUSH_INTERVAL_MS * 2);
    expect(mockRecord).toHaveBeenCalledTimes(2);
  });
});
