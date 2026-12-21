import { act, renderHook } from "@testing-library/react-native";

import { useLockoutRemainingMs } from "./use-lockout-remaining";

describe("useLockoutRemainingMs", () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => jest.useRealTimers());

  it("is 0 without a lockout and never re-renders on its own", async () => {
    let renders = 0;
    const { result } = await renderHook(() => {
      renders += 1;
      return useLockoutRemainingMs(null);
    });
    const before = renders;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current).toBe(0);
    expect(renders).toBe(before);
  });

  it("ticks down once a second and stops at 0", async () => {
    const { result } = await renderHook(() => useLockoutRemainingMs(1_000_000 + 2_500));
    expect(result.current).toBe(2_500);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current).toBe(1_500);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current).toBe(0);
  });

  it("measures a new lockout from now, and clears its timer when the lockout ends", async () => {
    const { result, rerender } = await renderHook(
      ({ until }: { until: number | null }) => useLockoutRemainingMs(until),
      { initialProps: { until: null as number | null } },
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await rerender({ until: 1_030_000 + 10_000 });
    expect(result.current).toBe(10_000);
    await rerender({ until: null });
    expect(result.current).toBe(0);
  });
});
