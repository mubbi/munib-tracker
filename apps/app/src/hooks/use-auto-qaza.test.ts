import { act, renderHook } from "@testing-library/react-native";

import { nextAutoQazaCheckAt, runAutoQazaPass } from "@/lib/auto-qaza/run";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";

import { useAutoQaza } from "./use-auto-qaza";

jest.mock("@/lib/auto-qaza/run", () => ({
  runAutoQazaPass: jest.fn(),
  nextAutoQazaCheckAt: jest.fn(),
}));
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest.mock("@/stores/preferences-store", () => {
  const state = { isReady: true, prefs: { autoQazaMissed: true, activeExcusedReason: null } };
  return {
    preferencesStore: { getState: () => state, subscribe: () => () => undefined },
    usePreferencesReady: () => true,
  };
});
jest.mock("@/stores/location-store", () => {
  const state = { isReady: true, location: { latitude: 24.86, longitude: 67 } };
  return { locationStore: { getState: () => state, subscribe: () => () => undefined } };
});
jest.mock("@/stores/tracker-store", () => {
  const state = { isReady: true };
  return { trackerStore: { getState: () => state, subscribe: () => () => undefined } };
});

const NOW = new Date("2026-11-30T12:00:00Z").getTime();
const runPass = jest.mocked(runAutoQazaPass);
const deliver = jest.fn();

let appState: ReturnType<typeof captureAppStateListener>;

/** Lets `.catch().finally(arm)` settle. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  appState = captureAppStateListener();
  // The next fard ends in 30 minutes.
  jest.mocked(nextAutoQazaCheckAt).mockImplementation(() => new Date(Date.now() + 30 * 60_000));
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("useAutoQaza (MOB-Q-25)", () => {
  it("leaves no re-arm timer behind when two passes overlap and the hook unmounts", async () => {
    const mountPass = deferred<void>();
    const foregroundPass = deferred<void>();
    runPass.mockReturnValueOnce(mountPass.promise).mockReturnValueOnce(foregroundPass.promise);
    const { unmount } = await renderHook(() => useAutoQaza(deliver));

    // A foreground while the mount-time pass is still running: both settle and re-arm.
    await act(async () => appState.emit("active"));
    mountPass.resolve();
    foregroundPass.resolve();
    await settle();
    expect(runPass).toHaveBeenCalledTimes(2);

    // e.g. Reset app data deactivates it.
    await unmount();
    runPass.mockResolvedValue(undefined);
    await act(async () => {
      jest.advanceTimersByTime(2 * 60 * 60_000);
    });

    expect(runPass).toHaveBeenCalledTimes(2);
  });

  it("keeps a single re-arm timer after overlapping passes: one pass when the next fard ends", async () => {
    const mountPass = deferred<void>();
    const foregroundPass = deferred<void>();
    runPass.mockReturnValueOnce(mountPass.promise).mockReturnValueOnce(foregroundPass.promise);
    const { unmount } = await renderHook(() => useAutoQaza(deliver));
    await act(async () => appState.emit("active"));
    mountPass.resolve();
    foregroundPass.resolve();
    await settle();
    expect(runPass).toHaveBeenCalledTimes(2);

    runPass.mockResolvedValue(undefined);
    await act(async () => {
      jest.advanceTimersByTime(30 * 60_000 + 1_000);
    });
    await settle();

    // Each overlapping pass used to leave its own timer: two passes here, not one.
    expect(runPass).toHaveBeenCalledTimes(3);
    await unmount();
  });

  it("does nothing until it is active", async () => {
    await renderHook(() => useAutoQaza(deliver, false));
    expect(runPass).not.toHaveBeenCalled();
  });
});
