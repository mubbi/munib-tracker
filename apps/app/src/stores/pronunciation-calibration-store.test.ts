import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  pronunciationCalibrationStore,
  useEnsurePronunciationCalibrationLoaded,
  usePronunciationCalibration,
} from "./pronunciation-calibration-store";

const KEY = DB_KEYS.quranPronunciationCalibration;
const AT = "2026-11-01T00:00:00.000Z";
const realLoad = pronunciationCalibrationStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  pronunciationCalibrationStore.setState({ calibration: null, isReady: false, load: realLoad });
});

describe("pronunciationCalibrationStore", () => {
  it("loads a stored calibration (clamped) or null for junk", async () => {
    await writeJSON(KEY, { offset: -9, at: AT });
    await pronunciationCalibrationStore.getState().load();
    expect(pronunciationCalibrationStore.getState()).toMatchObject({
      calibration: { offset: -3, at: AT },
      isReady: true,
    });

    await writeJSON(KEY, { offset: "x" });
    await pronunciationCalibrationStore.getState().load();
    expect(pronunciationCalibrationStore.getState().calibration).toBeNull();
  });

  it("setOffset loads first, clamps, stamps and persists", async () => {
    await pronunciationCalibrationStore.getState().setOffset(-1.5);
    const { calibration, isReady } = pronunciationCalibrationStore.getState();
    expect(isReady).toBe(true);
    expect(calibration).toEqual({ offset: -1.5, at: expect.any(String) });
    expect(await readJSON(KEY, null)).toEqual(calibration);

    await pronunciationCalibrationStore.getState().setOffset(2);
    expect(pronunciationCalibrationStore.getState().calibration?.offset).toBe(0);
  });

  it("setOffset on a ready store does not reload", async () => {
    const load = jest.fn(async () => undefined);
    pronunciationCalibrationStore.setState({ isReady: true, load });
    await pronunciationCalibrationStore.getState().setOffset(-1);
    expect(load).not.toHaveBeenCalled();
    expect(pronunciationCalibrationStore.getState().calibration?.offset).toBe(-1);
  });

  it("clear removes the calibration", async () => {
    await pronunciationCalibrationStore.getState().setOffset(-1);
    await pronunciationCalibrationStore.getState().clear();
    expect(pronunciationCalibrationStore.getState().calibration).toBeNull();
    expect(await readJSON(KEY, null)).toBeNull();
  });
});

describe("hooks", () => {
  it("loads on mount and follows the store", async () => {
    await writeJSON(KEY, { offset: -2, at: AT });
    const { result } = await renderHook(() => {
      useEnsurePronunciationCalibrationLoaded();
      return usePronunciationCalibration();
    });
    await waitFor(() => expect(result.current).toEqual({ offset: -2, at: AT }));
    await act(async () => {
      await pronunciationCalibrationStore.getState().clear();
    });
    expect(result.current).toBeNull();
  });

  it("does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    pronunciationCalibrationStore.setState({ isReady: true, load });
    await renderHook(() => useEnsurePronunciationCalibrationLoaded());
    expect(load).not.toHaveBeenCalled();
  });
});
