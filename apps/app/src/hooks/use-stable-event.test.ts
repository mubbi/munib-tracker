import { renderHook } from "@testing-library/react-native";

import { useStableEvent } from "./use-stable-event";

describe("useStableEvent", () => {
  it("keeps one identity and calls the latest handler", async () => {
    const calls: string[] = [];
    const { result, rerender } = await renderHook(
      ({ label }: { label: string }) =>
        useStableEvent((suffix: string) => {
          calls.push(`${label}${suffix}`);
          return calls.length;
        }),
      { initialProps: { label: "a" } },
    );
    const first = result.current;
    expect(first("1")).toBe(1);
    await rerender({ label: "b" });
    expect(result.current).toBe(first);
    expect(result.current("2")).toBe(2);
    expect(calls).toEqual(["a1", "b2"]);
  });
});
