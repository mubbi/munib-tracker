import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  dhulHijjahStore,
  useDhulHijjahActions,
  useDhulHijjahYear,
  useEnsureDhulHijjahLoaded,
} from "./dhul-hijjah-store";

const YEAR = 1448;
const realLoad = dhulHijjahStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  dhulHijjahStore.setState({ years: {}, isReady: false, load: realLoad });
});

const yearState = () => dhulHijjahStore.getState().years["1448"];

describe("dhulHijjahStore", () => {
  it("loads and sanitizes the stored years", async () => {
    await writeJSON(DB_KEYS.dhulHijjah, {
      "1448": { hijriYear: 1448, dailyChecks: { "fast::2027-05-10": true }, tashriq: {} },
      nonsense: {},
    });
    await dhulHijjahStore.getState().load();
    expect(Object.keys(dhulHijjahStore.getState().years)).toEqual(["1448"]);
    expect(yearState()?.dailyChecks).toEqual({ "fast::2027-05-10": true });
  });

  it("applyYear loads first, starts from an empty year and persists", async () => {
    await useDhulHijjahActions().toggleDaily(YEAR, "fast", "2027-05-10");
    expect(dhulHijjahStore.getState().isReady).toBe(true);
    expect(yearState()?.dailyChecks).toEqual({ "fast::2027-05-10": true });
    expect(await readJSON<Record<string, unknown>>(DB_KEYS.dhulHijjah, {})).toHaveProperty("1448");
  });

  it("applyYear writes nothing when the transition returns the same state", async () => {
    await writeJSON(DB_KEYS.dhulHijjah, {
      "1448": { hijriYear: 1448, dailyChecks: {}, tashriq: {} },
    });
    await dhulHijjahStore.getState().load();
    const before = yearState();
    await AsyncStorage.clear();
    await dhulHijjahStore.getState().applyYear(YEAR, (state) => state);
    expect(yearState()).toBe(before);
    expect(await readJSON(DB_KEYS.dhulHijjah, null)).toBeNull();
  });
});

describe("actions", () => {
  const actions = useDhulHijjahActions();

  it("toggles Takbir al-Tashriq after a fard", async () => {
    await actions.toggleTashriq(YEAR, "2027-05-11", "fajr");
    expect(yearState()?.tashriq).toEqual({ "2027-05-11::fajr": true });
    await actions.toggleTashriq(YEAR, "2027-05-11", "fajr");
    expect(yearState()?.tashriq).toEqual({});
  });

  it("sets and clears the udhiyah intention and plan", async () => {
    await actions.setIntendsUdhiyah(YEAR, true);
    expect(yearState()?.intendsUdhiyah).toEqual({ since: expect.any(String) });
    await actions.setUdhiyahPlan(YEAR, { animal: "sheep", via: "self", status: "planned" });
    expect(yearState()?.udhiyah).toMatchObject({ animal: "sheep" });
    await actions.setUdhiyahPlan(YEAR, null);
    expect(yearState()?.udhiyah).toBeUndefined();
    await actions.setIntendsUdhiyah(YEAR, false);
    expect(yearState()?.intendsUdhiyah).toBeNull();
  });

  it("load reloads from storage", async () => {
    await writeJSON(DB_KEYS.dhulHijjah, {
      "1449": { hijriYear: 1449, dailyChecks: {}, tashriq: {} },
    });
    await actions.load();
    expect(Object.keys(dhulHijjahStore.getState().years)).toEqual(["1449"]);
  });

  it("the hook returns the same stable action object", async () => {
    const { result } = await renderHook(() => useDhulHijjahActions());
    expect(result.current).toBe(actions);
  });
});

describe("hooks", () => {
  it("useEnsureDhulHijjahLoaded loads; useDhulHijjahYear follows the store", async () => {
    await writeJSON(DB_KEYS.dhulHijjah, {
      "1448": { hijriYear: 1448, dailyChecks: {}, tashriq: {} },
    });
    const { result } = await renderHook(() => {
      useEnsureDhulHijjahLoaded();
      return useDhulHijjahYear(YEAR);
    });
    await waitFor(() => expect(result.current?.hijriYear).toBe(1448));
    await act(async () => {
      await useDhulHijjahActions().toggleDaily(YEAR, "takbir", "2027-05-09");
    });
    expect(result.current?.dailyChecks).toEqual({ "takbir::2027-05-09": true });
  });

  it("useEnsureDhulHijjahLoaded does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    dhulHijjahStore.setState({ isReady: true, load });
    await renderHook(() => useEnsureDhulHijjahLoaded());
    expect(load).not.toHaveBeenCalled();
  });
});
