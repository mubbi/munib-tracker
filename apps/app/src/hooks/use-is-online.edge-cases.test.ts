import { act, renderHook } from "@testing-library/react-native";
import * as Network from "expo-network";

import { useIsOnline } from "./use-is-online";

jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(),
  addNetworkStateListener: jest.fn(),
}));

type NetState = { isConnected?: boolean | null; isInternetReachable?: boolean | null };

const getState = Network.getNetworkStateAsync as jest.Mock;
const addListener = Network.addNetworkStateListener as jest.Mock;

async function mountAndSettle() {
  const hook = await renderHook(() => useIsOnline());
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

beforeEach(() => {
  jest.clearAllMocks();
  getState.mockResolvedValue({ isConnected: false, isInternetReachable: false });
});

describe("useIsOnline with a stubbed or unavailable network module", () => {
  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["null", null],
    ["an object without remove()", {}],
  ])("unmounts cleanly when the listener returns %s", async (_label, subscription) => {
    addListener.mockReturnValue(subscription);
    const { result, unmount } = await mountAndSettle();

    // The initial read still drives the state.
    expect(result.current).toBe(false);
    await expect(unmount()).resolves.toBeUndefined();
  });

  it("still follows change events when the subscription cannot be removed", async () => {
    let listener: ((state: NetState) => void) | undefined;
    addListener.mockImplementation((cb: (state: NetState) => void) => {
      listener = cb;
      return {};
    });
    getState.mockResolvedValue({ isConnected: true, isInternetReachable: true });
    const { result, unmount } = await mountAndSettle();
    expect(result.current).toBe(true);

    await act(async () => listener?.({ isConnected: true, isInternetReachable: false }));
    expect(result.current).toBe(false);
    await unmount();
  });
});
