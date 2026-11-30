import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  EMPTY_FOCUS_LOCK_DEVICE,
  focusLockStore,
  pruneEndedIds,
  useEnsureFocusLockLoaded,
  useFocusLockDevice,
} from "./focus-lock-store";

const KEY = DB_KEYS.focusLockDevice;
const realLoad = focusLockStore.getState().load;
const NOW = new Date(2026, 10, 30, 12);

beforeEach(async () => {
  await AsyncStorage.clear();
  focusLockStore.setState({ ...EMPTY_FOCUS_LOCK_DEVICE, isReady: false, load: realLoad });
});

afterEach(() => {
  jest.useRealTimers();
});

const deviceState = () => {
  const { setupDone, appsCount, endedIds, emergencyLog, isReady } = focusLockStore.getState();
  return { setupDone, appsCount, endedIds, emergencyLog, isReady };
};

describe("pruneEndedIds", () => {
  it("keeps unique ids of today and yesterday, dropping older and malformed ids", () => {
    expect(
      pruneEndedIds(
        ["2026-11-30:fajr", "2026-11-30:fajr", "2026-11-29:isha", "2026-11-28:asr", "garbage"],
        "2026-11-30",
      ),
    ).toEqual(["2026-11-30:fajr", "2026-11-29:isha"]);
  });
});

describe("load", () => {
  it("defaults to an empty device state", async () => {
    await focusLockStore.getState().load();
    expect(deviceState()).toEqual({ ...EMPTY_FOCUS_LOCK_DEVICE, isReady: true });
  });

  it("sanitizes stored values", async () => {
    await writeJSON(KEY, {
      setupDone: true,
      appsCount: 3.7,
      endedIds: ["2026-11-30:fajr", 4],
      emergencyLog: "nope",
    });
    await focusLockStore.getState().load();
    expect(deviceState()).toEqual({
      setupDone: true,
      appsCount: 3,
      endedIds: ["2026-11-30:fajr"],
      emergencyLog: [],
      isReady: true,
    });
  });

  it.each([
    ["a non-object", "corrupt"],
    ["null", null],
  ])("treats %s as empty", async (_label, raw) => {
    await writeJSON(KEY, raw);
    await focusLockStore.getState().load();
    expect(deviceState()).toEqual({ ...EMPTY_FOCUS_LOCK_DEVICE, isReady: true });
  });

  it.each([
    ["negative", -2],
    ["non-numeric", "5"],
  ])("drops a %s app count", async (_label, appsCount) => {
    await writeJSON(KEY, { appsCount });
    await focusLockStore.getState().load();
    expect(focusLockStore.getState().appsCount).toBe(0);
  });
});

describe("mutations", () => {
  it("patch merges and persists only the device fields", async () => {
    await focusLockStore.getState().patch({ setupDone: true, appsCount: 4 });
    expect(deviceState()).toMatchObject({ setupDone: true, appsCount: 4, isReady: true });
    expect(await readJSON(KEY, null)).toEqual({
      setupDone: true,
      appsCount: 4,
      endedIds: [],
      emergencyLog: [],
    });
  });

  it("markEnded records a window once, pruned to the last two days", async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    await writeJSON(KEY, { endedIds: ["2026-11-20:fajr"] });
    await focusLockStore.getState().markEnded("2026-11-30:dhuhr");
    expect(focusLockStore.getState().endedIds).toEqual(["2026-11-30:dhuhr"]);

    await AsyncStorage.clear();
    await focusLockStore.getState().markEnded("2026-11-30:dhuhr");
    // Already recorded in the store: no write happened.
    expect(await readJSON(KEY, null)).toBeNull();
  });

  it("recordEmergency merges unlock times and ignores an empty batch", async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    await focusLockStore.getState().recordEmergency([]);
    expect(await readJSON(KEY, null)).toBeNull();

    const at = new Date(2026, 10, 29, 9).toISOString();
    await focusLockStore.getState().recordEmergency([at, at]);
    expect(focusLockStore.getState().emergencyLog).toEqual([at]);
  });

  it("clear forgets everything on this device", async () => {
    await focusLockStore.getState().patch({ setupDone: true, appsCount: 2 });
    await focusLockStore.getState().clear();
    expect(deviceState()).toEqual({ ...EMPTY_FOCUS_LOCK_DEVICE, isReady: true });
    expect(await readJSON(KEY, null)).toEqual(EMPTY_FOCUS_LOCK_DEVICE);
  });
});

describe("hooks", () => {
  it("loads on mount and exposes the device state", async () => {
    await writeJSON(KEY, { setupDone: true, appsCount: 2 });
    const { result } = await renderHook(() => {
      useEnsureFocusLockLoaded();
      return useFocusLockDevice();
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current).toEqual({
      setupDone: true,
      appsCount: 2,
      endedIds: [],
      emergencyLog: [],
      isReady: true,
    });
    await act(async () => {
      await focusLockStore.getState().patch({ appsCount: 5 });
    });
    expect(result.current.appsCount).toBe(5);
  });

  it("does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    focusLockStore.setState({ isReady: true, load });
    await renderHook(() => useEnsureFocusLockLoaded());
    expect(load).not.toHaveBeenCalled();
  });
});
