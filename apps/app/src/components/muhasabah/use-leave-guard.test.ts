import { act, renderHook } from "@testing-library/react-native";

import { isolateWithSharedReact } from "@/test-support/isolate";

type Prevented = (event: { data: { action: unknown } }) => void;

/** Loads the hook against an `expo-router` stub (with or without the guard hooks). */
function loadGuard(router: Record<string, unknown>) {
  return isolateWithSharedReact(() => {
    jest.doMock("expo-router", () => router);
    return (require("./use-leave-guard") as typeof import("./use-leave-guard")).useLeaveGuard;
  });
}

function withRouterHooks() {
  const state: { prevent: boolean; onPrevented: Prevented | null } = {
    prevent: false,
    onPrevented: null,
  };
  const dispatch = jest.fn();
  const useLeaveGuard = loadGuard({
    usePreventRemove: (prevent: boolean, onPrevented: Prevented) => {
      state.prevent = prevent;
      state.onPrevented = onPrevented;
    },
    useNavigation: () => ({ dispatch }),
  });
  /** Simulates a back / swipe while the guard holds it. */
  const leave = (action: unknown) =>
    act(() => {
      state.onPrevented?.({ data: { action } });
    });
  return { state, dispatch, leave, useLeaveGuard };
}

describe("useLeaveGuard", () => {
  it("holds navigation only while dirty", async () => {
    const { state, useLeaveGuard } = withRouterHooks();
    const { rerender } = await renderHook(({ dirty }) => useLeaveGuard(dirty), {
      initialProps: { dirty: false },
    });
    expect(state.prevent).toBe(false);
    await rerender({ dirty: true });
    expect(state.prevent).toBe(true);
  });

  it("asks on a held leave, and cancel keeps the user here", async () => {
    const { dispatch, leave, useLeaveGuard } = withRouterHooks();
    const { result } = await renderHook(() => useLeaveGuard(true));
    expect(result.current.visible).toBe(false);
    await leave({ type: "GO_BACK" });
    expect(result.current.visible).toBe(true);
    await act(() => result.current.cancel());
    expect(result.current.visible).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("replays the held navigation once confirmed and stops guarding", async () => {
    const { state, dispatch, leave, useLeaveGuard } = withRouterHooks();
    const { result } = await renderHook(() => useLeaveGuard(true));
    await leave({ type: "GO_BACK" });
    await act(() => result.current.confirm());
    expect(dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(result.current.visible).toBe(false);
    expect(state.prevent).toBe(false);
  });

  it("confirming with nothing held dispatches nothing", async () => {
    const { dispatch, useLeaveGuard } = withRouterHooks();
    const { result } = await renderHook(() => useLeaveGuard(true));
    await act(() => result.current.confirm());
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("never triggers when the router has no guard hooks", async () => {
    const useLeaveGuard = loadGuard({});
    const { result } = await renderHook(() => useLeaveGuard(true));
    expect(result.current.visible).toBe(false);
    await act(() => result.current.confirm());
    expect(result.current.visible).toBe(false);
  });
});
