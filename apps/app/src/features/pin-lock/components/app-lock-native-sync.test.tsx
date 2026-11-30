import { act, render } from "@testing-library/react-native";

import { AppLockNativeSync } from "@/features/pin-lock/components/app-lock-native-sync";
import { reapplySecureWindow, syncAppLockToNative } from "@/features/pin-lock/lib/app-lock-native";
import type { PinLockContextValue } from "@/features/pin-lock/providers/pin-lock-provider";
import { captureAppStateListener } from "@/test-support/app-state";

let mockPinLock: Partial<PinLockContextValue> = {};

jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  usePinLock: () => mockPinLock,
}));
jest.mock("@/features/pin-lock/lib/app-lock-native", () => ({
  syncAppLockToNative: jest.fn(async () => undefined),
  reapplySecureWindow: jest.fn(async () => undefined),
}));

const appState = captureAppStateListener();
const sync = jest.mocked(syncAppLockToNative);
const reapply = jest.mocked(reapplySecureWindow);

const ON = { isReady: true, isPinEnabled: true, hasStoredPin: true };

async function renderSync(state: Partial<PinLockContextValue>) {
  mockPinLock = state;
  return render(<AppLockNativeSync />);
}

beforeEach(() => jest.clearAllMocks());

describe("AppLockNativeSync (MOB-SEC-9 / MOB-SEC-15)", () => {
  it("waits for the PIN state to load before writing anything", async () => {
    await renderSync({ isReady: false, isPinEnabled: false, hasStoredPin: false });
    expect(sync).not.toHaveBeenCalled();
    expect(appState.isArmed()).toBe(false);
  });

  it("mirrors App Lock on once loaded", async () => {
    await renderSync(ON);
    expect(sync).toHaveBeenCalledWith(true);
  });

  it.each([
    ["App Lock is off", { ...ON, isPinEnabled: false }],
    ["no PIN is stored", { ...ON, hasStoredPin: false }],
  ])("mirrors off when %s", async (_label, state) => {
    await renderSync(state);
    expect(sync).toHaveBeenCalledWith(false);
  });

  it("follows App Lock being turned off and on", async () => {
    const view = await renderSync(ON);
    mockPinLock = { ...ON, isPinEnabled: false };
    await view.rerender(<AppLockNativeSync />);
    mockPinLock = ON;
    await view.rerender(<AppLockNativeSync />);
    expect(sync.mock.calls.map(([enabled]) => enabled)).toEqual([true, false, true]);
  });

  it("re-applies FLAG_SECURE on every foreground while App Lock is on", async () => {
    await renderSync(ON);
    await act(async () => {
      appState.emit("background");
      appState.emit("active");
    });
    expect(reapply).toHaveBeenCalledTimes(1);
    expect(reapply).toHaveBeenCalledWith(true);
  });

  it("stops listening once App Lock is off", async () => {
    const view = await renderSync(ON);
    mockPinLock = { ...ON, isPinEnabled: false };
    await view.rerender(<AppLockNativeSync />);
    await act(async () => {
      appState.emit("active");
    });
    expect(reapply).not.toHaveBeenCalled();
    expect(appState.isArmed()).toBe(false);
  });
});
