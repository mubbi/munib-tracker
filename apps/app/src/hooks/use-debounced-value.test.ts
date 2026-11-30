import { act, renderHook } from "@testing-library/react-native";

import { useDebouncedValue } from "@/hooks/use-debounced-value";

describe("useDebouncedValue", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function setup(initial: string, delayMs = 180) {
    return renderHook(({ value }: { value: string }) => useDebouncedValue(value, delayMs), {
      initialProps: { value: initial },
    });
  }

  it("returns the first value immediately", async () => {
    const { result } = await setup("seed");
    expect(result.current).toBe("seed");
  });

  it("updates only once the value has been stable for the delay", async () => {
    const { result, rerender } = await setup("");
    await rerender({ value: "p" });
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    await rerender({ value: "pr" });
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    // 200 ms since the first keystroke, but only 100 ms since the last one.
    expect(result.current).toBe("");
    await act(async () => {
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe("pr");
  });
});
