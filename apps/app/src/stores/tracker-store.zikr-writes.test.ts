import { addDays, getLocalDateString } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";

import { PrayerRepository, ZikrRepository } from "@/db";
import { onTrackingChanged } from "@/lib/sync/tracking-changes";
import { captureAppStateListener } from "@/test-support/app-state";
import { loadTrackerStore, resetTrackerStore } from "@/test-support/store";

import {
  flushPendingZikrWrites,
  trackerStore,
  useDailySummary,
  ZIKR_WRITE_DEBOUNCE_MS,
} from "./tracker-store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const appState = captureAppStateListener();
const state = () => trackerStore.getState();
const TAPS = 33;

beforeEach(resetTrackerStore);
afterEach(() => jest.restoreAllMocks());

/**
 * Counts storage reads from now on. AsyncStorage's jest mock is already a
 * `jest.fn`, so `spyOn` hands back the same mock with every earlier call
 * (the `beforeEach` load) still recorded — clear it first.
 */
function spyOnStorageReads() {
  const getItem = jest.spyOn(AsyncStorage, "getItem");
  getItem.mockClear();
  return getItem;
}

/** Taps a tasbeeh `TAPS` times without awaiting each write, like the counter screen. */
function tapTasbeeh(zikrId = "after_prayer-tasbih", target = 33) {
  const writes: Promise<void>[] = [];
  for (let count = 1; count <= TAPS; count += 1) {
    writes.push(state().setZikrCount(zikrId, count, target, { prayerId: "fajr" }));
  }
  return writes;
}

describe("tasbeeh taps (MOB-Q-5)", () => {
  it("coalesces a burst of taps into one write and one tracker recompute", async () => {
    const getAll = jest.spyOn(PrayerRepository, "getAll");
    const getItem = spyOnStorageReads();

    await act(async () => {
      await Promise.all(tapTasbeeh());
    });

    // Before: every tap re-read the whole history (ensureContinuingExcusedPeriod +
    // recompute = 2 × PrayerRepository.getAll and ~20 AsyncStorage reads per tap).
    // After: one batched write + one recompute for the whole burst.
    expect(getAll.mock.calls.length).toBeLessThanOrEqual(2);
    expect(getItem.mock.calls.length).toBeLessThanOrEqual(20);
    expect(state().zikrCounts["after_prayer-tasbih::fajr"]).toBe(33);
    expect(state().summary.zikrCompleted).toBe(1);
    expect(state().achievementStats.zikrCompleted).toBe(1);
    const [stored] = await ZikrRepository.getByDate(getLocalDateString());
    expect(stored).toMatchObject({ count: 33, completed: true, prayerId: "fajr" });
  });

  it("updates today's count right away, with no storage read per tap", async () => {
    const getItem = spyOnStorageReads();
    let pending: Promise<void>[] = [];
    try {
      await act(async () => {
        pending = tapTasbeeh();
      });
      expect(state().zikrCounts["after_prayer-tasbih::fajr"]).toBe(TAPS);
      expect(getItem).not.toHaveBeenCalled();
    } finally {
      // Never leave taps queued for the next test's fresh storage.
      await act(async () => {
        await Promise.all(pending);
      });
    }
  });

  it("re-renders a daily-summary subscriber once per burst, not once per tap", async () => {
    let renders = 0;
    await renderHook(() => {
      renders += 1;
      return useDailySummary();
    });
    const initial = renders;
    await act(async () => {
      await Promise.all(tapTasbeeh());
    });
    // The burst completes one zikr: one new summary. Taps themselves don't touch it.
    expect(renders - initial).toBe(1);
  });

  it("signals cloud sync once per flush", async () => {
    const listener = jest.fn();
    const unsubscribe = onTrackingChanged(listener);
    try {
      await act(async () => {
        await Promise.all(tapTasbeeh());
      });
    } finally {
      unsubscribe();
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("flushes queued taps when the app leaves the foreground (no debounce timer needed)", async () => {
    // Frozen timers: only the background transition can start the write.
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
      let pending: Promise<void>[] = [];
      await act(async () => {
        pending = tapTasbeeh();
      });
      expect(appState.isArmed()).toBe(true);
      expect(await ZikrRepository.getByDate(getLocalDateString())).toEqual([]);

      await act(async () => {
        appState.emit("background");
        await Promise.all(pending);
      });
      const [stored] = await ZikrRepository.getByDate(getLocalDateString());
      expect(stored?.count).toBe(TAPS);
    } finally {
      jest.useRealTimers();
    }
  });

  it("a burst that never pauses is still written by the max-wait timer", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
      const writes: Promise<void>[] = [];
      await act(async () => {
        // A tap every 300 ms keeps resetting the debounce…
        for (let count = 1; count <= 8; count += 1) {
          writes.push(state().setZikrCount("z1", count, 100));
          jest.advanceTimersByTime(300);
        }
      });
      // …but the max-wait timer fired at 2 s, after the 7th tap.
      await act(async () => {
        await Promise.all(writes.slice(0, 7));
      });
      expect((await ZikrRepository.getByDate(getLocalDateString()))[0]?.count).toBe(7);

      await act(async () => {
        jest.advanceTimersByTime(ZIKR_WRITE_DEBOUNCE_MS);
        await Promise.all(writes);
      });
      expect((await ZikrRepository.getByDate(getLocalDateString()))[0]?.count).toBe(8);
    } finally {
      jest.useRealTimers();
    }
  });

  it("costs far less than writing each tap on its own (before/after evidence)", async () => {
    const getAll = jest.spyOn(PrayerRepository, "getAll");
    const getItem = spyOnStorageReads();
    const cost = () => ({
      historyScans: getAll.mock.calls.length,
      reads: getItem.mock.calls.length,
    });
    const reset = () => {
      getAll.mockClear();
      getItem.mockClear();
    };

    // "Before": one persisted write + full recompute per tap — what every
    // setZikrCount did (the unbatched writer still does it per call).
    await act(async () => {
      for (let count = 1; count <= TAPS; count += 1) {
        await state().setZikrCounts([{ zikrId: "z-before", count, target: 33 }]);
      }
    });
    const perTapWrites = cost();
    reset();

    await act(async () => {
      await Promise.all(tapTasbeeh("z-after"));
    });
    const coalesced = cost();

    expect(perTapWrites.historyScans).toBeGreaterThanOrEqual(2 * TAPS);
    expect(coalesced.historyScans).toBeLessThanOrEqual(2);
    expect(coalesced.reads * 10).toBeLessThan(perTapWrites.reads);
    // Printed for the change log.
    console.info(
      `[MOB-Q-5] ${TAPS} taps: before ${perTapWrites.historyScans} history scans / ${perTapWrites.reads} storage reads; after ${coalesced.historyScans} / ${coalesced.reads}`,
    );
  });

  it("an explicit flush persists everything before a relaunch reads it back", async () => {
    await act(async () => {
      tapTasbeeh();
      await flushPendingZikrWrites();
    });
    await loadTrackerStore();
    expect(state().zikrCounts["after_prayer-tasbih::fajr"]).toBe(TAPS);
  });

  it("keeps the latest count per zikr, salah and day in one batch", async () => {
    const yesterday = addDays(getLocalDateString(), -1);
    await act(async () => {
      await Promise.all([
        state().setZikrCount("z1", 1, 10),
        state().setZikrCount("z1", 2, 10),
        state().setZikrCount("z1", 1, 10),
        state().setZikrCount("z1", 3, 10, { prayerId: "asr" }),
        state().setZikrCountOnDate(yesterday, "z1", 7, 10),
      ]);
    });
    const today = await ZikrRepository.getByDate(getLocalDateString());
    expect(Object.fromEntries(today.map((e) => [e.prayerId ?? "-", e.count]))).toEqual({
      "-": 1,
      asr: 3,
    });
    expect((await ZikrRepository.getByDate(yesterday)).map((e) => e.count)).toEqual([7]);
    expect(state().zikrCounts).toEqual({ z1: 1, "z1::asr": 3 });
  });

  it("lands queued taps before any other tracker write, so increments aren't lost", async () => {
    await act(async () => {
      void state().setZikrCount("z1", 5, 10);
      await state().incrementZikr("z1", 10);
    });
    expect(state().zikrCounts.z1).toBe(6);
    expect((await ZikrRepository.getByDate(getLocalDateString()))[0]?.count).toBe(6);
  });

  it("a refresh lands queued taps first", async () => {
    await act(async () => {
      void state().setZikrCount("z1", 4, 10);
      await state().refresh();
    });
    expect((await ZikrRepository.getByDate(getLocalDateString()))[0]?.count).toBe(4);
    expect(state().zikrCounts.z1).toBe(4);
  });

  it("a tap during an in-flight recompute isn't rolled back by it", async () => {
    await act(async () => {
      const refresh = state().refresh();
      void state().setZikrCount("z1", 5, 10);
      await refresh;
    });
    expect(state().zikrCounts.z1).toBe(5);
    await act(async () => {
      await flushPendingZikrWrites();
    });
    expect((await ZikrRepository.getByDate(getLocalDateString()))[0]?.count).toBe(5);
  });

  it("keeps unchanged slices' identity across a recompute", async () => {
    const before = state();
    await act(async () => {
      await state().refresh();
    });
    const after = state();
    expect(after.summary).toBe(before.summary);
    expect(after.achievementStats).toBe(before.achievementStats);
    expect(after.qazaCounters).toBe(before.qazaCounters);
    expect(after.devotionProgress).toBe(before.devotionProgress);
  });

  it("rejects every waiting caller when the batched write fails", async () => {
    jest.spyOn(ZikrRepository, "setCounts").mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      const results = await Promise.allSettled([
        state().setZikrCount("z1", 1, 10),
        state().setZikrCount("z1", 2, 10),
      ]);
      expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    });
  });
});
