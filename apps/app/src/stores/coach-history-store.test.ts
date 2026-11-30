import { emptyCoachHistory } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  coachHistoryStore,
  useCoachHistory,
  useCoachHistoryReady,
  useEnsureCoachHistoryLoaded,
} from "./coach-history-store";

const STORED = {
  ...emptyCoachHistory(),
  snoozedWeek: "2026-11-23",
  updatedAt: "2026-11-24T00:00:00.000Z",
};

const realLoad = coachHistoryStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  coachHistoryStore.setState({ data: emptyCoachHistory(), isReady: false, load: realLoad });
});

describe("coachHistoryStore", () => {
  it("loads and sanitizes the stored blob", async () => {
    await writeJSON(DB_KEYS.coachHistory, { ...STORED, junk: true });
    await coachHistoryStore.getState().load();
    expect(coachHistoryStore.getState()).toMatchObject({ data: STORED, isReady: true });
  });

  it("loads an empty history when nothing is stored", async () => {
    await coachHistoryStore.getState().load();
    expect(coachHistoryStore.getState().data).toEqual(emptyCoachHistory());
  });

  it("apply loads first, then persists a changed history", async () => {
    await writeJSON(DB_KEYS.coachHistory, STORED);
    await coachHistoryStore.getState().apply((data) => ({ ...data, snoozedWeek: "2026-11-30" }));
    expect(coachHistoryStore.getState().data.snoozedWeek).toBe("2026-11-30");
    expect(await readJSON(DB_KEYS.coachHistory, null)).toMatchObject({ snoozedWeek: "2026-11-30" });
  });

  it("apply skips the write when the transition returns the same object", async () => {
    coachHistoryStore.setState({ data: emptyCoachHistory(), isReady: true });
    await coachHistoryStore.getState().apply((data) => data);
    expect(await readJSON(DB_KEYS.coachHistory, null)).toBeNull();
  });
});

describe("hooks", () => {
  it("useEnsureCoachHistoryLoaded loads once; the selectors follow the store", async () => {
    await writeJSON(DB_KEYS.coachHistory, STORED);
    const { result } = await renderHook(() => {
      useEnsureCoachHistoryLoaded();
      return { data: useCoachHistory(), ready: useCoachHistoryReady() };
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.data).toEqual(STORED);
  });

  it("useEnsureCoachHistoryLoaded does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    coachHistoryStore.setState({ isReady: true, load });
    await renderHook(() => useEnsureCoachHistoryLoaded());
    expect(load).not.toHaveBeenCalled();
  });
});
