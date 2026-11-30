import { renderHook } from "@testing-library/react-native";

import type { computeFocusPlan, FocusPlanSnapshot } from "@/lib/focus-lock/controller";
import type { FocusWindow } from "@/lib/focus-lock/plan";
import { defined } from "@/test-support/assert";
import { lastCallArgs } from "@/test-support/mock-calls";

import { useFocusPlan } from "./use-focus-lock";

type PlanInput = Parameters<typeof computeFocusPlan>[0];

const mockNow = new Date("2026-11-30T12:00:00");
const mockState = {
  prefs: { focusLock: {} },
  location: { latitude: 21.42, longitude: 39.83 },
  tracker: { date: "2026-11-30", prayerStatus: { fajr: "prayed" } },
  focus: { endedIds: ["2026-11-30:fajr"] },
  timetable: null as object | null,
};
const mockCompute = jest.fn();
const mockIqamahOn = jest.fn();
const mockEnsureLoaded = jest.fn();
const mockUseNow = jest.fn((_tickMs: number) => mockNow);

jest.mock("@/hooks/use-now", () => ({ useNow: (tickMs: number) => mockUseNow(tickMs) }));
jest.mock("@/lib/focus-lock/controller", () => ({
  computeFocusPlan: (...args: unknown[]) => mockCompute(...args),
}));
jest.mock("@/lib/masjid/home-masjid", () => ({
  useHomeIqamahTimetable: () => mockState.timetable,
}));
jest.mock("@/lib/masjid/iqamah-on", () => ({
  iqamahOn: (...args: unknown[]) => mockIqamahOn(...args),
}));
jest.mock("@/stores/create-store", () => ({
  useStore: (store: { getState: () => unknown }, select: (s: unknown) => unknown) =>
    select(store.getState()),
}));
jest.mock("@/stores/focus-lock-store", () => ({
  focusLockStore: { getState: () => mockState.focus },
  useEnsureFocusLockLoaded: () => mockEnsureLoaded(),
}));
jest.mock("@/stores/location-store", () => ({ useLocation: () => mockState.location }));
jest.mock("@/stores/preferences-store", () => ({ usePreferences: () => mockState.prefs }));
jest.mock("@/stores/tracker-store", () => ({
  trackerStore: { getState: () => mockState.tracker },
}));

const at = (hhmm: string) => new Date(`2026-11-30T${hhmm}:00`);
const windowOf = (id: string, start: string, end: string): FocusWindow => ({
  id: `2026-11-30:${id}`,
  date: "2026-11-30",
  prayers: [id as FocusWindow["prayers"][number]],
  start: at(start),
  end: at(end),
  anchor: "adhan",
});

const ACTIVE = windowOf("dhuhr", "11:50", "12:20");
const NEXT = windowOf("asr", "15:10", "15:40");

beforeEach(() => {
  mockCompute.mockReset();
  mockIqamahOn.mockReset();
  mockEnsureLoaded.mockReset();
  mockUseNow.mockClear();
  mockState.timetable = null;
  mockCompute.mockImplementation(
    (): FocusPlanSnapshot =>
      ({ prefs: {}, windows: [ACTIVE, NEXT], days: [], iqamahAvailable: false }) as never,
  );
});

describe("useFocusPlan", () => {
  it("feeds the stores into the plan and picks the active + next windows", async () => {
    const { result } = await renderHook(() => useFocusPlan(15_000));

    expect(mockEnsureLoaded).toHaveBeenCalled();
    expect(mockUseNow).toHaveBeenCalledWith(15_000);
    const [input, now] = lastCallArgs(mockCompute) as [PlanInput, Date];
    expect(now).toBe(mockNow);
    expect(input).toMatchObject({
      prefs: mockState.prefs,
      location: mockState.location,
      trackerDate: "2026-11-30",
      prayerStatus: mockState.tracker.prayerStatus,
      endedIds: mockState.focus.endedIds,
      iqamah: null,
    });
    expect(result.current.active).toBe(ACTIVE);
    expect(result.current.next).toBe(NEXT);
    expect(result.current.now).toBe(mockNow);
    expect(result.current.windows).toEqual([ACTIVE, NEXT]);
  });

  it("ticks every 30 s by default", async () => {
    await renderHook(() => useFocusPlan());
    expect(mockUseNow).toHaveBeenCalledWith(30_000);
  });

  it("anchors to the home masjid's iqamah timetable when one is cached", async () => {
    const timetable = { id: "masjid" };
    mockState.timetable = timetable;
    mockIqamahOn.mockReturnValue("13:15");

    await renderHook(() => useFocusPlan());

    const [input] = lastCallArgs(mockCompute) as [PlanInput];
    const lookup = defined(input.iqamah, "iqamah lookup");
    expect(lookup("2026-11-30", "dhuhr")).toBe("13:15");
    expect(mockIqamahOn).toHaveBeenCalledWith("2026-11-30", "dhuhr", timetable);
  });
});
