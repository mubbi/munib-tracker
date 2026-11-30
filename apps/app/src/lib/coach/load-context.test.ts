import type { CoachSources } from "./context";

const mockBuild = jest.fn((sources: CoachSources) => ({ built: sources }));
jest.mock("./context", () => ({
  buildCoachContext: (sources: CoachSources) => mockBuild(sources),
}));

jest.mock("@/db", () => ({
  PrayerRepository: { getAll: jest.fn(async () => [{ id: "p" }]) },
  ZikrRepository: {
    getAll: jest.fn(async () => [
      { id: "z", zikrId: "m-1", date: "2026-11-14", count: 3, target: 3, completed: true },
    ]),
  },
  QazaRepository: {
    getCounters: jest.fn(async () => [{ remaining: 3 }]),
    getAllDailyProgress: jest.fn(async () => ({ "2026-11-14": { completed: {} } })),
    getSchedule: jest.fn(async () => ({ targets: {} })),
  },
  QuranRepository: { getReadingProgress: jest.fn(async () => ({ 1: { updatedAt: "x" } })) },
  QuranPracticeRepository: {
    get: jest.fn(async () => ({ items: [{ endedAt: "2026-11-15T10:00:00.000Z" }] })),
  },
}));

const mockMuhasabah = jest.fn(async (_weekStart: string) => ({ reviewDays: 2 }));
jest.mock("@/lib/muhasabah/muhasabah-store", () => ({
  readMuhasabahWeekSummary: (weekStart: string) => mockMuhasabah(weekStart),
}));
const mockFamily = jest.fn(async (_asOf: string) => null);
jest.mock("@/lib/family-ties/family-ties-store", () => ({
  readFamilyTiesSummary: (asOf: string) => mockFamily(asOf),
}));
jest.mock("@/stores/quran-reading-log-store", () => ({
  getQuranReadingLog: jest.fn(async () => ({ "2026-11-14": { seconds: 1, ayahs: 1, pages: 0 } })),
}));

type FakeState = Record<string, unknown> & { isReady: boolean; load: jest.Mock };

function mockFakeStore(state: Record<string, unknown>) {
  const current: FakeState = { isReady: false, load: jest.fn(), ...state } as FakeState;
  current.load = jest.fn(async () => {
    current.isReady = true;
  });
  return { getState: () => current, state: current };
}

jest.mock("@/stores/khatm-store", () => ({
  khatmStore: mockFakeStore({ plan: { days: 30, startDate: "2026-11-01" }, ayahsRead: 12 }),
}));
jest.mock("@/stores/khushu-store", () => ({ khushuStore: mockFakeStore({ items: ["k"] }) }));
jest.mock("@/stores/sadaqah-store", () => ({
  sadaqahStore: mockFakeStore({ log: [{ at: new Date(2026, 10, 14, 9).toISOString() }] }),
}));
jest.mock("@/stores/sunnah-habits-store", () => ({
  sunnahHabitsStore: mockFakeStore({ data: { selected: ["miswak"] } }),
}));
jest.mock("@/stores/voluntary-fasting-store", () => ({
  voluntaryFastingStore: mockFakeStore({ entries: { "2026-11-14": { status: "fasted" } } }),
}));
jest.mock("@/stores/focus-lock-store", () => ({
  focusLockStore: mockFakeStore({ setupDone: true, emergencyLog: ["2026-11-14T10:00:00.000Z"] }),
}));

import { focusLockStore } from "@/stores/focus-lock-store";
import { khatmStore } from "@/stores/khatm-store";
import { khushuStore } from "@/stores/khushu-store";
import { preferencesStore } from "@/stores/preferences-store";

import { loadCoachContext } from "./load-context";

type Fake = { state: FakeState };
const fake = (store: unknown) => (store as Fake).state;

function lastSources(): CoachSources {
  const call = mockBuild.mock.calls.at(-1);
  if (!call) throw new Error("buildCoachContext was not called");
  return call[0];
}

describe("loadCoachContext", () => {
  beforeEach(() => {
    mockBuild.mockClear();
  });

  it("loads unready stores, reads every tracker and builds the context", async () => {
    fake(khatmStore).isReady = false;
    fake(khushuStore).isReady = true;
    fake(khushuStore).load.mockClear();

    const result = await loadCoachContext("2026-11-13", "2026-11-20");

    expect(fake(khatmStore).load).toHaveBeenCalled();
    expect(fake(khushuStore).load).not.toHaveBeenCalled();
    expect(mockMuhasabah).toHaveBeenCalledWith("2026-11-13");
    expect(mockFamily).toHaveBeenCalledWith("2026-11-19");

    const sources = lastSources();
    expect(result).toEqual({ built: sources });
    expect(sources).toMatchObject({
      today: "2026-11-20",
      weekStart: "2026-11-13",
      prayerLogs: [{ id: "p" }],
      qazaCounters: [{ remaining: 3 }],
      qazaSchedule: { targets: {} },
      khatm: { plan: { days: 30, startDate: "2026-11-01" }, read: 12 },
      khushu: ["k"],
      quranReadingProgress: { 1: { updatedAt: "x" } },
      quranReadingLog: { "2026-11-14": { seconds: 1, ayahs: 1, pages: 0 } },
      practiceSessionEnds: ["2026-11-15T10:00:00.000Z"],
      habits: { selected: ["miswak"] },
      voluntaryFasting: { "2026-11-14": { status: "fasted" } },
      prefs: preferencesStore.getState().prefs,
      muhasabah: { reviewDays: 2 },
      family: null,
      focusLock: { emergencyLog: ["2026-11-14T10:00:00.000Z"] },
    });
    expect(sources.habitContext.zikrCountsFor("2026-11-14")).toEqual({ "m-1": 3 });
    expect(sources.habitContext.zikrCountsFor("2026-11-15")).toBeUndefined();
    expect([...sources.habitContext.sadaqahDates]).toEqual(["2026-11-14"]);
  });

  it("passes no focus-lock data when focus lock was never set up", async () => {
    fake(focusLockStore).setupDone = false;
    await loadCoachContext("2026-11-13", "2026-11-20");
    expect(lastSources().focusLock).toBeNull();
    fake(focusLockStore).setupDone = true;
  });

  it("defaults today to the local date", async () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 21, 12) });
    try {
      await loadCoachContext("2026-11-13");
    } finally {
      jest.useRealTimers();
    }
    expect(lastSources().today).toBe("2026-11-21");
  });
});
