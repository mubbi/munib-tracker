import { act, renderHook } from "@testing-library/react-native";

import {
  RECORD_DELAY_MS,
  recordAdhkarDay,
  useAdhkarDayRecorder,
} from "@/hooks/use-adhkar-day-recorder";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests, ZIKR_CORPUS } from "@/lib/zikr";
import { ensureZikrListsLoaded, zikrListsStore } from "@/stores/zikr-lists-store";
import { captureAppStateListener } from "@/test-support/app-state";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetZikrListsStores, stubStoreAction } from "@/test-support/store";

const DAY = "2026-11-20";

const mockDayCounts = { current: {} as Record<string, number>, ready: true };
jest.mock("@/hooks/use-adhkar-clock", () => ({
  useAdhkarClock: () => ({ date: "2026-11-20" }),
}));
jest.mock("@/hooks/use-adhkar-day-counts", () => ({
  useAdhkarDayCounts: () => ({ counts: mockDayCounts.current, ready: mockDayCounts.ready }),
}));
const days = () => zikrListsStore.getState().days;

beforeEach(async () => {
  __setZikrItemsForTests([buildZikrItem({ id: "m-1", categoryId: "morning", targetCount: 3 })]);
  await resetZikrListsStores();
});
afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

describe("recordAdhkarDay", () => {
  it("freezes the day once something was recited", async () => {
    await recordAdhkarDay(DAY, { "m-1": 3 });

    expect(days()[DAY]?.morning).toEqual({ completed: 1, total: 1, started: true });
  });

  it("keeps no record for a day with nothing recited", async () => {
    await recordAdhkarDay(DAY, {});

    expect(days()).toEqual({});
  });

  it("updates a kept day even when its counts go back to zero (an undo)", async () => {
    await recordAdhkarDay(DAY, { "m-1": 1 });
    await recordAdhkarDay(DAY, {});

    expect(days()[DAY]?.morning).toEqual({ completed: 0, total: 1, started: false });
  });

  it("waits for the zikr corpus instead of loading it", async () => {
    const peek = jest.spyOn(ZIKR_CORPUS, "peek").mockReturnValue(undefined);

    await recordAdhkarDay(DAY, { "m-1": 3 });

    expect(days()).toEqual({});
    peek.mockRestore();
  });
});

describe("useAdhkarDayRecorder", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    mockDayCounts.ready = true;
  });

  /** Renders the recorder over `counts`; returns a way to fire AppState changes. */
  async function renderRecorder(counts: Record<string, number>) {
    // Both stores loaded up front: a late personal-adhkar load bumps the lists version.
    await ensureZikrListsLoaded();
    mockDayCounts.current = counts;
    const appState = captureAppStateListener();
    jest.useFakeTimers();
    const hook = await renderHook(() => useAdhkarDayRecorder());
    return { ...hook, appState };
  }

  /** Lets the async record reach the store — without firing the delay timer. */
  const settle = () => act(() => jest.advanceTimersByTimeAsync(0));

  it("records the day once the taps settle", async () => {
    await renderRecorder({ "m-1": 3 });
    await settle();
    expect(days()).toEqual({});

    await act(() => jest.advanceTimersByTimeAsync(RECORD_DELAY_MS));

    expect(days()[DAY]?.morning).toEqual({ completed: 1, total: 1, started: true });
  });

  it("records at once when the app leaves the foreground before the delay", async () => {
    const { appState } = await renderRecorder({ "m-1": 1 });

    await act(async () => appState.emit("background"));
    await settle();

    expect(days()[DAY]?.morning).toEqual({ completed: 0, total: 1, started: true });
  });

  it("records nothing until the day's counts are loaded", async () => {
    mockDayCounts.ready = false;
    const { appState } = await renderRecorder({ "m-1": 3 });

    await act(async () => appState.emit("background"));
    await act(() => jest.advanceTimersByTimeAsync(RECORD_DELAY_MS));

    expect(days()).toEqual({});
  });

  it("does not record when the app only comes back to the foreground", async () => {
    const { appState } = await renderRecorder({ "m-1": 3 });

    await act(async () => appState.emit("active"));
    await settle();

    expect(days()).toEqual({});
  });

  it("records a change once, even when backgrounded and then the delay passes", async () => {
    // Resolves without touching the store, so no list-version bump re-runs the effect.
    const recordDay = stubStoreAction(zikrListsStore, "recordDay", async () => undefined);
    const { appState } = await renderRecorder({ "m-1": 3 });

    await act(async () => appState.emit("background"));
    await settle();
    const recorded = recordDay.mock.calls.length;
    expect(recorded).toBeGreaterThan(0);

    await act(async () => appState.emit("inactive"));
    await act(() => jest.advanceTimersByTimeAsync(RECORD_DELAY_MS));

    expect(recordDay).toHaveBeenCalledTimes(recorded);
  });

  it("swallows a failed save (the next change records the day again)", async () => {
    const recordDay = stubStoreAction(zikrListsStore, "recordDay", () =>
      Promise.reject(new Error("disk full")),
    );
    await renderRecorder({ "m-1": 3 });

    await act(() => jest.advanceTimersByTimeAsync(RECORD_DELAY_MS));

    expect(recordDay).toHaveBeenCalledTimes(1);
    expect(days()).toEqual({});
  });
});
