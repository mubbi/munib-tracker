import { MODEL_STALL_TIMEOUT_MS, startStallWatchdog } from "./stall-watchdog";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("startStallWatchdog", () => {
  it("fires once when no byte arrives in time (time to first byte included)", () => {
    const onStall = jest.fn();
    const watchdog = startStallWatchdog(onStall);
    jest.advanceTimersByTime(MODEL_STALL_TIMEOUT_MS - 1);
    expect(onStall).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(watchdog.stalled).toBe(true);
    watchdog.progress(10);
    jest.advanceTimersByTime(MODEL_STALL_TIMEOUT_MS * 2);
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it("restarts the timer only when the byte count grows", () => {
    const onStall = jest.fn();
    const watchdog = startStallWatchdog(onStall, 100);
    jest.advanceTimersByTime(90);
    watchdog.progress(5);
    jest.advanceTimersByTime(90);
    expect(onStall).not.toHaveBeenCalled();
    // The same count again (a progress event with no new data) is no progress.
    watchdog.progress(5);
    jest.advanceTimersByTime(10);
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it("never fires after stop", () => {
    const onStall = jest.fn();
    const watchdog = startStallWatchdog(onStall, 100);
    watchdog.stop();
    watchdog.progress(1);
    jest.advanceTimersByTime(1_000);
    expect(onStall).not.toHaveBeenCalled();
    expect(watchdog.stalled).toBe(false);
  });
});
