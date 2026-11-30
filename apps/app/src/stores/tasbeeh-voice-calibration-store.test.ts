import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { BACKUP_KEYS, DB_KEYS, RESET_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { MAX_CALIBRATION_RELAX, MAX_CALIBRATION_TIGHTEN } from "@/lib/tasbeeh-voice/gate";

import {
  tasbeehVoiceCalibrationStore,
  useEnsureTasbeehVoiceCalibrationLoaded,
  useTasbeehVoiceCalibration,
} from "./tasbeeh-voice-calibration-store";

const AT = "2026-07-01T10:00:00.000Z";

function resetStore() {
  tasbeehVoiceCalibrationStore.setState({ calibration: {}, isReady: false });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetStore();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("tasbeeh voice calibration store (NF-3.20)", () => {
  it("is device-only: wiped by reset, never in a backup", () => {
    expect(RESET_KEYS).toContain(DB_KEYS.tasbeehVoiceCalibration);
    expect(BACKUP_KEYS).not.toContain(DB_KEYS.tasbeehVoiceCalibration);
  });

  it("loads an empty calibration when nothing is stored", async () => {
    await tasbeehVoiceCalibrationStore.getState().load();
    expect(tasbeehVoiceCalibrationStore.getState()).toMatchObject({
      calibration: {},
      isReady: true,
    });
  });

  it.each([
    ["a string", "garbage"],
    ["null", null],
    ["a number", 42],
  ])("treats a stored %s as no calibration", async (_label, raw) => {
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, raw);
    await tasbeehVoiceCalibrationStore.getState().load();
    expect(tasbeehVoiceCalibrationStore.getState().calibration).toEqual({});
  });

  it("keeps only valid phrase entries and clamps their offsets", async () => {
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      subhanallah: { thresholdOffset: 5, at: AT },
      alhamdulillah: { thresholdOffset: -5, at: AT },
      allahu_akbar: { thresholdOffset: 0.05, at: AT },
      not_a_phrase: { thresholdOffset: 0.1, at: AT },
      tahlil: null,
      istighfar: "nope",
      subhanallah_wb: { thresholdOffset: "0.1", at: AT },
    });
    await tasbeehVoiceCalibrationStore.getState().load();
    expect(tasbeehVoiceCalibrationStore.getState().calibration).toEqual({
      subhanallah: { thresholdOffset: MAX_CALIBRATION_TIGHTEN, at: AT },
      alhamdulillah: { thresholdOffset: -MAX_CALIBRATION_RELAX, at: AT },
      allahu_akbar: { thresholdOffset: 0.05, at: AT },
    });
  });

  it("drops an entry whose timestamp is not a string", async () => {
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      subhanallah: { thresholdOffset: 0.1, at: 123 },
    });
    await tasbeehVoiceCalibrationStore.getState().load();
    expect(tasbeehVoiceCalibrationStore.getState().calibration).toEqual({});
  });

  it("setOffset loads first, then clamps, stamps and persists the offset", async () => {
    jest.useFakeTimers({ now: new Date(AT) });
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      alhamdulillah: { thresholdOffset: 0.1, at: "2026-01-01T00:00:00.000Z" },
    });
    await tasbeehVoiceCalibrationStore.getState().setOffset("subhanallah", 9);
    const expected = {
      alhamdulillah: { thresholdOffset: 0.1, at: "2026-01-01T00:00:00.000Z" },
      subhanallah: { thresholdOffset: MAX_CALIBRATION_TIGHTEN, at: AT },
    };
    expect(tasbeehVoiceCalibrationStore.getState()).toMatchObject({
      calibration: expected,
      isReady: true,
    });
    expect(await readJSON(DB_KEYS.tasbeehVoiceCalibration, null)).toEqual(expected);
  });

  it("setOffset on a ready store does not reload from disk", async () => {
    await tasbeehVoiceCalibrationStore.getState().load();
    // A disk write behind the store's back is not picked up once ready.
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      tahlil: { thresholdOffset: 0.1, at: AT },
    });
    await tasbeehVoiceCalibrationStore.getState().setOffset("istighfar", -0.1);
    expect(Object.keys(tasbeehVoiceCalibrationStore.getState().calibration)).toEqual(["istighfar"]);
  });

  it("clear(phrase) removes just that phrase; clear() removes all", async () => {
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      subhanallah: { thresholdOffset: 0.1, at: AT },
      tahlil: { thresholdOffset: -0.1, at: AT },
      istighfar: { thresholdOffset: 0, at: AT },
    });
    // Not ready yet → clear loads first.
    await tasbeehVoiceCalibrationStore.getState().clear("tahlil");
    expect(Object.keys(tasbeehVoiceCalibrationStore.getState().calibration).sort()).toEqual([
      "istighfar",
      "subhanallah",
    ]);
    expect(Object.keys(await readJSON<object>(DB_KEYS.tasbeehVoiceCalibration, {})).sort()).toEqual(
      ["istighfar", "subhanallah"],
    );

    await tasbeehVoiceCalibrationStore.getState().clear();
    expect(tasbeehVoiceCalibrationStore.getState().calibration).toEqual({});
    expect(await readJSON(DB_KEYS.tasbeehVoiceCalibration, null)).toEqual({});
  });
});

describe("hooks", () => {
  it("useEnsureTasbeehVoiceCalibrationLoaded loads once when not ready", async () => {
    await writeJSON(DB_KEYS.tasbeehVoiceCalibration, {
      subhanallah: { thresholdOffset: 0.1, at: AT },
    });
    const { result } = await renderHook(() => {
      useEnsureTasbeehVoiceCalibrationLoaded();
      return useTasbeehVoiceCalibration();
    });
    await waitFor(() =>
      expect(result.current).toEqual({ subhanallah: { thresholdOffset: 0.1, at: AT } }),
    );
    expect(tasbeehVoiceCalibrationStore.getState().isReady).toBe(true);
  });

  it("useEnsureTasbeehVoiceCalibrationLoaded skips the load when already ready", async () => {
    tasbeehVoiceCalibrationStore.setState({ isReady: true });
    const load = jest.spyOn(tasbeehVoiceCalibrationStore.getState(), "load");
    await renderHook(() => useEnsureTasbeehVoiceCalibrationLoaded());
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  it("useTasbeehVoiceCalibration re-renders on store changes", async () => {
    const { result } = await renderHook(() => useTasbeehVoiceCalibration());
    expect(result.current).toEqual({});
    await act(async () => {
      tasbeehVoiceCalibrationStore.setState({
        calibration: { tahlil: { thresholdOffset: 0.05, at: AT } },
      });
    });
    expect(result.current).toEqual({ tahlil: { thresholdOffset: 0.05, at: AT } });
  });
});
