import { act, renderHook } from "@testing-library/react-native";

import { captureAppStateListener } from "@/test-support/app-state";

import { useToday } from "./use-today";

const appState = captureAppStateListener();

// Local wall-clock times (the hook keys on the device's local calendar day).
const LATE_EVENING = new Date(2026, 10, 18, 23, 59, 30);

beforeEach(() => {
  jest.useFakeTimers({ now: LATE_EVENING });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("useToday", () => {
  it("returns the local day and rolls over at midnight", async () => {
    const { result, unmount } = await renderHook(() => useToday());
    expect(result.current).toBe("2026-11-18");
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe("2026-11-19");
    await unmount();
  });

  it("re-renders only when the day changes", async () => {
    let renders = 0;
    jest.setSystemTime(new Date(2026, 10, 18, 9, 0, 0));
    const { unmount } = await renderHook(() => {
      renders += 1;
      return useToday();
    });
    const afterMount = renders;
    await act(async () => {
      jest.advanceTimersByTime(10 * 60_000);
    });
    expect(renders).toBe(afterMount);
    await unmount();
  });

  it("catches up on foreground (timers may not have run in the background)", async () => {
    const { result, unmount } = await renderHook(() => useToday());
    expect(result.current).toBe("2026-11-18");
    jest.setSystemTime(new Date(2026, 10, 20, 8, 0, 0));
    await act(async () => {
      appState.emit("active");
    });
    expect(result.current).toBe("2026-11-20");
    await unmount();
  });

  it("stops its shared clock when the last subscriber unmounts", async () => {
    const first = await renderHook(() => useToday());
    const second = await renderHook(() => useToday());
    expect(appState.isArmed()).toBe(true);
    await first.unmount();
    expect(appState.isArmed()).toBe(true);
    await second.unmount();
    expect(appState.isArmed()).toBe(false);
  });
});
