import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { EMPTY_SUNNAH_HABITS, habitCheckKey } from "@/lib/sunnah-habits";

import {
  sunnahHabitsStore,
  useEnsureSunnahHabitsLoaded,
  useSunnahHabits,
  useSunnahHabitsActions,
  useSunnahHabitsReady,
} from "./sunnah-habits-store";

const KEY = DB_KEYS.sunnahHabits;
const realLoad = sunnahHabitsStore.getState().load;
const data = () => sunnahHabitsStore.getState().data;

beforeEach(async () => {
  await AsyncStorage.clear();
  sunnahHabitsStore.setState({ data: EMPTY_SUNNAH_HABITS, isReady: false, load: realLoad });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("sunnahHabitsStore", () => {
  it("loads and sanitizes the stored blob", async () => {
    await writeJSON(KEY, { ...EMPTY_SUNNAH_HABITS, selected: ["miswak", "not-a-habit"] });
    await sunnahHabitsStore.getState().load();
    expect(sunnahHabitsStore.getState().isReady).toBe(true);
    expect(data().selected).toEqual(["miswak"]);
  });

  it("apply loads first and persists a change", async () => {
    await useSunnahHabitsActions().add("miswak");
    expect(sunnahHabitsStore.getState().isReady).toBe(true);
    expect(data().selected).toEqual(["miswak"]);
    expect(await readJSON(KEY, null)).toMatchObject({ selected: ["miswak"] });
  });

  it("apply skips the write when nothing changed", async () => {
    sunnahHabitsStore.setState({ isReady: true });
    await useSunnahHabitsActions().remove("miswak");
    expect(await readJSON(KEY, null)).toBeNull();
    expect(data()).toBe(EMPTY_SUNNAH_HABITS);
  });
});

describe("actions", () => {
  const actions = useSunnahHabitsActions();

  it("adds, moves, reorders and removes habits", async () => {
    await actions.add("miswak");
    await actions.add("smile");
    await actions.add("spread_salam");
    await actions.move("spread_salam", -1);
    expect(data().selected).toEqual(["miswak", "spread_salam", "smile"]);
    await actions.reorder(["smile", "miswak", "spread_salam"]);
    expect(data().selected).toEqual(["smile", "miswak", "spread_salam"]);
    await actions.remove("miswak");
    expect(data().selected).toEqual(["smile", "spread_salam"]);
  });

  it("adds a custom habit with and without a count target", async () => {
    await actions.addCustom("Read a page", 3);
    await actions.addCustom("Call parents");
    const [counted, plain] = data().custom;
    expect(counted).toMatchObject({ title: "Read a page", target: 3 });
    expect(counted?.id).toMatch(/^custom:/);
    expect(plain).toMatchObject({ title: "Call parents" });
    expect(plain).not.toHaveProperty("target");
    expect(data().selected).toEqual([counted?.id, plain?.id]);
  });

  it("tunes a count target, sets a day value and toggles a tick", async () => {
    await actions.setTarget("salawat", 50);
    expect(data().targets).toEqual({ salawat: 50 });
    await actions.setValue("salawat", "2026-11-30", 20);
    expect(data().checks[habitCheckKey("salawat", "2026-11-30")]).toBe(20);

    jest.useFakeTimers({
      now: new Date(2026, 10, 30, 12),
      doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
    });
    const day = "2026-11-30";
    await actions.toggle("miswak", day);
    expect(data().checks[habitCheckKey("miswak", day)]).toBe(1);
    await actions.toggle("miswak", day);
    expect(data().checks[habitCheckKey("miswak", day)]).toBeUndefined();
  });

  it("marks the daily spotlight as seen", async () => {
    await actions.markSpotlightSeen("smile", "2026-11-30");
    expect(data().spotlightSeen).toEqual({ smile: "2026-11-30" });
  });

  it("load reloads from storage", async () => {
    await writeJSON(KEY, { ...EMPTY_SUNNAH_HABITS, selected: ["smile"] });
    await actions.load();
    expect(data().selected).toEqual(["smile"]);
  });
});

describe("hooks", () => {
  it("loads on mount; the selectors follow the store", async () => {
    await writeJSON(KEY, { ...EMPTY_SUNNAH_HABITS, selected: ["miswak"] });
    const { result } = await renderHook(() => {
      useEnsureSunnahHabitsLoaded();
      return {
        data: useSunnahHabits(),
        ready: useSunnahHabitsReady(),
        actions: useSunnahHabitsActions(),
      };
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.data.selected).toEqual(["miswak"]);
    await act(async () => {
      await result.current.actions.add("smile");
    });
    expect(result.current.data.selected).toEqual(["miswak", "smile"]);
  });

  it("does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    sunnahHabitsStore.setState({ isReady: true, load });
    await renderHook(() => useEnsureSunnahHabitsLoaded());
    expect(load).not.toHaveBeenCalled();
  });
});
