import { act, renderHook } from "@testing-library/react-native";

import { syncNativePlan } from "@/lib/focus-lock/controller";
import type { NativeFocusTheme } from "@/lib/focus-lock/native";

import { useFocusTestRun } from "./use-focus-test-run";

jest.mock("@/lib/focus-lock/controller", () => ({ syncNativePlan: jest.fn() }));

const syncPlan = jest.mocked(syncNativePlan);
const THEME = {} as NativeFocusTheme;
const NOW = new Date("2026-11-30T12:00:00Z").getTime();

async function setup(hard = true) {
  return renderHook(() => useFocusTestRun(hard, THEME));
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  syncPlan.mockReset();
  syncPlan.mockResolvedValue({} as Awaited<ReturnType<typeof syncNativePlan>>);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("useFocusTestRun (MOB-Q-24)", () => {
  it("runs a test window, then clears it and restores the real plan", async () => {
    const { result } = await setup();

    await act(() => result.current.start());
    expect(result.current.test).not.toBeNull();
    expect(syncPlan).toHaveBeenLastCalledWith(THEME, [result.current.test]);

    const slot = result.current.test;
    if (!slot) throw new Error("no test window");
    await act(async () => {
      jest.advanceTimersByTime(slot.end.getTime() - slot.start.getTime());
    });

    expect(result.current.test).toBeNull();
    expect(syncPlan).toHaveBeenLastCalledWith(THEME);
    expect(result.current.failed).toBe(false);
  });

  it("re-enables Start and reports the failure when the native plan call rejects", async () => {
    syncPlan.mockRejectedValueOnce(new Error("FamilyControls not authorized"));
    const { result } = await setup();

    await act(() => result.current.start());

    // `test` back to null is what re-enables the Start button.
    expect(result.current.test).toBeNull();
    expect(result.current.failed).toBe(true);
    // The real plan is put back.
    expect(syncPlan).toHaveBeenLastCalledWith(THEME);
  });

  it("clears the failure on the next attempt", async () => {
    syncPlan.mockRejectedValueOnce(new Error("not authorized"));
    const { result } = await setup();
    await act(() => result.current.start());
    expect(result.current.failed).toBe(true);

    await act(() => result.current.start());

    expect(result.current.failed).toBe(false);
    expect(result.current.test).not.toBeNull();
  });

  it("never calls the native scheduler on soft-only devices", async () => {
    const { result } = await setup(false);
    await act(() => result.current.start());
    expect(result.current.test).not.toBeNull();
    expect(syncPlan).not.toHaveBeenCalled();
  });
});
