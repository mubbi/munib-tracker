import { act, renderHook } from "@testing-library/react-native";

import type { StoredLocation } from "@/lib/location";
import { buildStoredLocation } from "@/test-support/fixtures/location";

const mockCompute = jest.fn();
let mockLocation: StoredLocation;

jest.mock("@/lib/location", () => ({
  ...jest.requireActual("@/lib/location"),
  computeLocationPrayerTimes: (...args: unknown[]) => mockCompute(...args),
}));
jest.mock("@/stores/location-store", () => ({
  ...jest.requireActual("@/stores/location-store"),
  useLocation: () => mockLocation,
}));

import { useIshaToday } from "./use-isha-today";

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 24, 9, 30) });
  mockCompute.mockReset();
  mockLocation = buildStoredLocation();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("useIshaToday", () => {
  it("computes today's Isha for the device location at local noon", async () => {
    const isha = new Date(2026, 10, 24, 18, 45);
    mockCompute.mockReturnValue({ isha });
    const { result } = await renderHook(() => useIshaToday());
    expect(result.current.isha).toBe(isha);
    expect(result.current.now.getDate()).toBe(24);
    const [location, noon] = mockCompute.mock.calls[0] as [StoredLocation, Date];
    expect(location).toBe(mockLocation);
    expect(noon.getFullYear()).toBe(2026);
    expect(noon.getMonth()).toBe(10);
    expect(noon.getDate()).toBe(24);
    expect(noon.getHours()).toBe(12);
    expect(noon.getMinutes()).toBe(0);
  });

  it("is null when Isha can't be computed (invalid date)", async () => {
    mockCompute.mockReturnValue({ isha: new Date(Number.NaN) });
    const { result } = await renderHook(() => useIshaToday());
    expect(result.current.isha).toBeNull();
  });

  it("is null when the calculation throws", async () => {
    mockCompute.mockImplementation(() => {
      throw new Error("extreme latitude");
    });
    const { result } = await renderHook(() => useIshaToday());
    expect(result.current.isha).toBeNull();
  });

  it("recomputes only when the local day changes", async () => {
    mockCompute.mockReturnValue({ isha: new Date(2026, 10, 24, 18, 45) });
    await renderHook(() => useIshaToday());
    const callsAfterMount = mockCompute.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(60 * 60_000);
    });
    expect(mockCompute.mock.calls.length).toBe(callsAfterMount);
    await act(async () => {
      jest.advanceTimersByTime(15 * 60 * 60_000);
    });
    expect(mockCompute.mock.calls.length).toBe(callsAfterMount + 1);
    const noon = mockCompute.mock.calls.at(-1)?.[1] as Date;
    expect(noon.getDate()).toBe(25);
  });
});
