import type { VoluntaryFastingMap } from "@munib-tracker/shared/types";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  useEnsureVoluntaryFastingLoaded,
  useVoluntaryFastEntry,
  useVoluntaryFastingEntries,
  useVoluntaryFastingLoadError,
  useVoluntaryFastingReady,
  voluntaryFastingStore,
} from "./voluntary-fasting-store";

const mockMigrate = jest.fn<Promise<void>, []>();
jest.mock("@/lib/white-days-migration", () => ({
  migrateLegacyWhiteDaysChecklist: () => mockMigrate(),
}));

const NOW = "2026-07-10T08:00:00.000Z";
const OLD = "2026-07-01T00:00:00.000Z";
const DAY = "2026-07-09";

function stored(): Promise<VoluntaryFastingMap> {
  return readJSON<VoluntaryFastingMap>(DB_KEYS.voluntaryFasting, {});
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockMigrate.mockReset().mockResolvedValue(undefined);
  voluntaryFastingStore.setState({ entries: {}, isReady: false, loadError: null });
  jest.useFakeTimers({ now: new Date(NOW) });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("load", () => {
  it("runs the White Days migration, then reads the sanitized map", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, {
      [DAY]: { status: "fasted", updatedAt: OLD },
      "not-a-date": { status: "fasted", updatedAt: OLD },
    });
    await voluntaryFastingStore.getState().load();
    expect(mockMigrate).toHaveBeenCalledTimes(1);
    expect(voluntaryFastingStore.getState()).toMatchObject({
      entries: { [DAY]: { status: "fasted", updatedAt: OLD } },
      isReady: true,
      loadError: null,
    });
  });

  it("records the thrown error and stays not ready", async () => {
    const boom = new Error("disk");
    mockMigrate.mockRejectedValueOnce(boom);
    await voluntaryFastingStore.getState().load();
    expect(voluntaryFastingStore.getState().loadError).toBe(boom);
    expect(voluntaryFastingStore.getState().isReady).toBe(false);
  });

  it("substitutes an Error when the failure value is nullish, and clears it on retry", async () => {
    mockMigrate.mockRejectedValueOnce(undefined);
    await voluntaryFastingStore.getState().load();
    const error = voluntaryFastingStore.getState().loadError;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("voluntary fasting load failed");

    await voluntaryFastingStore.getState().load();
    expect(voluntaryFastingStore.getState().loadError).toBeNull();
    expect(voluntaryFastingStore.getState().isReady).toBe(true);
  });
});

describe("writeEntry", () => {
  it("defaults a new day to intended and stamps updatedAt", async () => {
    const written = await voluntaryFastingStore.getState().writeEntry(DAY, {});
    expect(written).toEqual({ status: "intended", updatedAt: NOW });
    expect(await stored()).toEqual({ [DAY]: { status: "intended", updatedAt: NOW } });
    expect(voluntaryFastingStore.getState().isReady).toBe(true);
  });

  it("merges the patch onto the live entry and truncates the note", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, {
      [DAY]: { status: "fasted", updatedAt: OLD, asQaza: true, qazaCounted: true, note: "keep" },
    });
    const keep = await voluntaryFastingStore.getState().writeEntry(DAY, {});
    expect(keep).toEqual({
      status: "fasted",
      updatedAt: NOW,
      asQaza: true,
      qazaCounted: true,
      note: "keep",
    });

    const long = "x".repeat(600);
    const next = await voluntaryFastingStore.getState().writeEntry(DAY, {
      status: "broken",
      note: long,
    });
    expect(next?.status).toBe("broken");
    expect(next?.note).toHaveLength(500);
    expect(next?.asQaza).toBe(true);
  });

  it("does not revive fields from a tombstone", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, {
      [DAY]: { status: "fasted", updatedAt: OLD, asQaza: true, deleted: true },
    });
    const written = await voluntaryFastingStore.getState().writeEntry(DAY, {});
    expect(written).toEqual({ status: "intended", updatedAt: NOW });
  });

  it("clearing an unknown day writes nothing and returns null", async () => {
    const written = await voluntaryFastingStore.getState().writeEntry(DAY, null);
    expect(written).toBeNull();
    expect(await stored()).toEqual({});
  });

  it("clearing a live day tombstones it without the roza flag", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, {
      [DAY]: { status: "fasted", updatedAt: OLD, asQaza: true, qazaCounted: true },
    });
    const written = await voluntaryFastingStore.getState().writeEntry(DAY, null);
    expect(written).toBeNull();
    expect((await stored())[DAY]).toEqual({
      status: "fasted",
      asQaza: true,
      deleted: true,
      updatedAt: NOW,
    });
  });

  it("clearing an existing tombstone re-stamps it", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, {
      [DAY]: { status: "intended", updatedAt: OLD, deleted: true },
    });
    await voluntaryFastingStore.getState().writeEntry(DAY, null);
    expect((await stored())[DAY]).toEqual({
      status: "intended",
      deleted: true,
      updatedAt: NOW,
    });
    expect(voluntaryFastingStore.getState().entries[DAY]?.deleted).toBe(true);
  });
});

describe("hooks", () => {
  it("useEnsureVoluntaryFastingLoaded loads when not ready", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, { [DAY]: { status: "fasted", updatedAt: OLD } });
    const { result } = await renderHook(() => {
      useEnsureVoluntaryFastingLoaded();
      return { ready: useVoluntaryFastingReady(), entries: useVoluntaryFastingEntries() };
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.entries).toEqual({ [DAY]: { status: "fasted", updatedAt: OLD } });
  });

  it("useEnsureVoluntaryFastingLoaded skips loading once ready", async () => {
    voluntaryFastingStore.setState({ isReady: true });
    await renderHook(() => useEnsureVoluntaryFastingLoaded());
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("useVoluntaryFastEntry hides tombstones and missing days", async () => {
    voluntaryFastingStore.setState({
      entries: {
        "2026-07-08": { status: "fasted", updatedAt: OLD },
        [DAY]: { status: "intended", updatedAt: OLD, deleted: true },
      },
    });
    const { result } = await renderHook(() => ({
      live: useVoluntaryFastEntry("2026-07-08"),
      cleared: useVoluntaryFastEntry(DAY),
      missing: useVoluntaryFastEntry("2026-07-07"),
    }));
    expect(result.current.live).toEqual({ status: "fasted", updatedAt: OLD });
    expect(result.current.cleared).toBeUndefined();
    expect(result.current.missing).toBeUndefined();
  });

  it("useVoluntaryFastingLoadError reflects the store's error", async () => {
    const { result } = await renderHook(() => useVoluntaryFastingLoadError());
    expect(result.current).toBeNull();
    const boom = new Error("x");
    await act(async () => {
      voluntaryFastingStore.setState({ loadError: boom });
    });
    expect(result.current).toBe(boom);
  });
});
