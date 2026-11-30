import { useAdhkarClock } from "@/hooks/use-adhkar-clock";
import { computeLocationPrayerTimes } from "@/lib/location";
import { currentPrayer } from "@/lib/prayer-times";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { renderHookWithTheme } from "@/test-support/render";

// 03:00 local on 3 July 2026 — before Fajr, so still the previous adhkar day.
let mockNow = new Date(2026, 6, 3, 3, 0);
let mockLocation = buildStoredLocation({ timeZone: undefined });

jest.mock("@/hooks/use-now", () => ({ useNow: () => mockNow }));
jest.mock("@/stores/location-store", () => ({ useLocation: () => mockLocation }));
jest.mock("@/lib/location", () => ({
  ...jest.requireActual("@/lib/location"),
  computeLocationPrayerTimes: jest.fn(),
}));
jest.mock("@/lib/prayer-times", () => ({
  ...jest.requireActual("@/lib/prayer-times"),
  currentPrayer: jest.fn(),
}));

const compute = jest.mocked(computeLocationPrayerTimes);
const current = jest.mocked(currentPrayer);

/** A full day of prayer instants on the given local calendar day. */
function day(y: number, m: number, d: number) {
  const at = (h: number) => new Date(y, m, d, h, 0);
  return {
    fajr: at(4),
    sunrise: at(5),
    dhuhr: at(13),
    asr: at(17),
    maghrib: at(21),
    isha: at(22),
  } as unknown as ReturnType<typeof computeLocationPrayerTimes>;
}

const INVALID = {
  fajr: new Date(Number.NaN),
  sunrise: new Date(Number.NaN),
  dhuhr: new Date(Number.NaN),
  asr: new Date(Number.NaN),
  maghrib: new Date(Number.NaN),
  isha: new Date(Number.NaN),
} as unknown as ReturnType<typeof computeLocationPrayerTimes>;

async function clock() {
  const { result } = await renderHookWithTheme(() => useAdhkarClock());
  return result.current;
}

beforeEach(() => {
  mockNow = new Date(2026, 6, 3, 3, 0);
  mockLocation = buildStoredLocation({ timeZone: undefined });
  compute.mockReset();
  current.mockReset();
  current.mockReturnValue({ id: "isha" } as ReturnType<typeof currentPrayer>);
});

describe("useAdhkarClock", () => {
  it("logs after Fajr under today with today's times", async () => {
    mockNow = new Date(2026, 6, 3, 14, 0);
    compute.mockReturnValue(day(2026, 6, 3));
    current.mockReturnValue({ id: "dhuhr" } as ReturnType<typeof currentPrayer>);
    const result = await clock();
    expect(result.date).toBe("2026-07-03");
    expect(result.times?.dhuhr).toEqual(new Date(2026, 6, 3, 13, 0));
    expect(result.currentAfterSalah).toBe("dhuhr");
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("keeps last night's adhkar day and times before Fajr", async () => {
    compute.mockReturnValueOnce(day(2026, 6, 3)).mockReturnValueOnce(day(2026, 6, 2));
    const result = await clock();
    expect(result.date).toBe("2026-07-02");
    expect(result.times?.isha).toEqual(new Date(2026, 6, 2, 22, 0));
    expect(result.currentAfterSalah).toBe("isha");
    const previous = compute.mock.calls[1]?.[1] as Date;
    expect(previous.getDate()).toBe(2);
  });

  it("falls back to today's times when yesterday's cannot be computed", async () => {
    compute.mockReturnValueOnce(day(2026, 6, 3)).mockReturnValueOnce(INVALID);
    const result = await clock();
    expect(result.date).toBe("2026-07-02");
    expect(result.times?.isha).toEqual(new Date(2026, 6, 3, 22, 0));
  });

  it("returns the plain calendar day without times when they are invalid (polar night)", async () => {
    compute.mockReturnValue(INVALID);
    const result = await clock();
    expect(result).toMatchObject({ date: "2026-07-03", times: null, currentAfterSalah: "fajr" });
    expect(current).not.toHaveBeenCalled();
  });

  it("returns the fallback when the calculation throws", async () => {
    compute.mockImplementation(() => {
      throw new Error("bad coordinates");
    });
    const result = await clock();
    expect(result).toMatchObject({ date: "2026-07-03", times: null, currentAfterSalah: "fajr" });
    expect(result.now).toBe(mockNow);
  });
});
