import { renderHook } from "@testing-library/react-native";

import {
  getCurrentPathname,
  setCurrentPathname,
  useGoBack,
  useTrackCurrentPathname,
} from "@/lib/navigation";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
  setMockPathname,
} from "@/test-support/mocks/expo-router";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

beforeEach(() => {
  resetExpoRouterMock();
  mockRouterCanDismiss.mockReturnValue(false);
});
afterEach(() => setCurrentPathname(null));

describe("useTrackCurrentPathname", () => {
  it("mirrors the router pathname into getCurrentPathname", async () => {
    setMockPathname("/qaza/planner");
    await renderHook(() => useTrackCurrentPathname());
    expect(getCurrentPathname()).toBe("/qaza/planner");
  });
});

describe("useGoBack", () => {
  it("replaces with the current screen's parent hub by default", async () => {
    setMockPathname("/qaza/planner");
    const { result } = await renderHook(() => useGoBack());
    result.current();
    expect(mockRouter.replace).toHaveBeenCalledWith("/qaza");
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it("keeps an explicit fallback", async () => {
    setMockPathname("/qaza/planner");
    const { result } = await renderHook(() => useGoBack("/settings"));
    result.current();
    expect(mockRouter.replace).toHaveBeenCalledWith("/settings");
  });

  it("pops when the router can dismiss", async () => {
    mockRouterCanDismiss.mockReturnValue(true);
    const { result } = await renderHook(() => useGoBack());
    result.current();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
