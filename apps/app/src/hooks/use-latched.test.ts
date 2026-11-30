import { renderHook } from "@testing-library/react-native";

import { useLatched } from "./use-latched";

describe("useLatched", () => {
  it("keeps the value from the render where the keys last changed", async () => {
    const { result, rerender } = await renderHook(
      ({ value, key }: { value: number; key: string }) => useLatched(value, [key]),
      { initialProps: { value: 1, key: "a" } },
    );
    expect(result.current).toBe(1);
    await rerender({ value: 2, key: "a" });
    expect(result.current).toBe(1);
    await rerender({ value: 3, key: "b" });
    expect(result.current).toBe(3);
    await rerender({ value: 4, key: "b" });
    expect(result.current).toBe(3);
  });
});
