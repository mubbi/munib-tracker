import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";

import {
  partnerGoalStore,
  setPartnerGoal,
  useEnsurePartnerGoalsLoaded,
  usePartnerGoal,
} from "./partner-goal-store";

async function stored(): Promise<unknown> {
  const raw = await AsyncStorage.getItem(DB_KEYS.partnerGoals);
  return raw == null ? null : JSON.parse(raw);
}

/** The real action, restored before each test (a spy is copied into every later state). */
const realLoad = partnerGoalStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  partnerGoalStore.setState({ goals: {}, isReady: false, load: realLoad });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("partnerGoalStore", () => {
  it("loads and sanitizes the stored goals", async () => {
    await AsyncStorage.setItem(
      DB_KEYS.partnerGoals,
      JSON.stringify({
        "c-1": { kind: "quranPages", pages: 9999 },
        "c-2": { kind: "nonsense" },
        "c-3": { kind: "custom", label: "  Read tafsir  " },
      }),
    );
    await partnerGoalStore.getState().load();
    expect(partnerGoalStore.getState()).toMatchObject({
      isReady: true,
      goals: {
        "c-1": { kind: "quranPages", pages: 604 },
        "c-3": { kind: "custom", label: "Read tafsir" },
      },
    });
  });

  it("saves a sanitized goal per circle and removes it again", async () => {
    await setPartnerGoal("c-1", { kind: "quranPages", pages: 0 });
    await setPartnerGoal("c-2", { kind: "wird" });
    expect(partnerGoalStore.getState().goals).toEqual({
      "c-1": { kind: "quranPages", pages: 1 },
      "c-2": { kind: "wird" },
    });
    expect(await stored()).toEqual({
      "c-1": { kind: "quranPages", pages: 1 },
      "c-2": { kind: "wird" },
    });

    await setPartnerGoal("c-1", null);
    expect(partnerGoalStore.getState()).toMatchObject({
      isReady: true,
      goals: { "c-2": { kind: "wird" } },
    });
    expect(await stored()).toEqual({ "c-2": { kind: "wird" } });
  });

  it("treats an invalid goal as clearing it", async () => {
    await setPartnerGoal("c-1", { kind: "fard5" });
    await setPartnerGoal("c-1", { kind: "custom", label: "   " });
    expect(partnerGoalStore.getState().goals).toEqual({});
  });
});

describe("hooks", () => {
  it("loads the goals once on first use", async () => {
    await AsyncStorage.setItem(DB_KEYS.partnerGoals, JSON.stringify({ "c-1": { kind: "fard5" } }));
    const load = jest.spyOn(partnerGoalStore.getState(), "load");
    const { result, rerender } = await renderHook(() => useEnsurePartnerGoalsLoaded());
    await waitFor(() => expect(result.current).toBe(true));
    await rerender({});
    expect(load).toHaveBeenCalledTimes(1);
    expect(partnerGoalStore.getState().goals).toEqual({ "c-1": { kind: "fard5" } });
  });

  it("does not reload when the goals are already ready", async () => {
    partnerGoalStore.setState({ isReady: true });
    const load = jest.spyOn(partnerGoalStore.getState(), "load");
    const { result } = await renderHook(() => useEnsurePartnerGoalsLoaded());
    expect(result.current).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it("reads one circle's goal (null when unknown or without a circle)", async () => {
    const { result, rerender } = await renderHook(
      ({ id }: { id: string | undefined }) => usePartnerGoal(id),
      { initialProps: { id: "c-1" as string | undefined } },
    );
    expect(result.current).toBeNull();

    await act(async () => {
      await setPartnerGoal("c-1", { kind: "wird" });
    });
    expect(result.current).toEqual({ kind: "wird" });

    await rerender({ id: undefined });
    expect(result.current).toBeNull();
  });
});
