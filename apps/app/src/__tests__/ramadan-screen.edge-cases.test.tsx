import { getLocalDateString } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import RamadanScreen from "@/app/ramadan";
import { WEB_HYDRATION_ANCHOR } from "@/hooks/use-now";
import { hijriMonthLength, hijriToGregorian } from "@/lib/hijri";
import { DEFAULT_LOCATION } from "@/lib/location";
import { getRamadanInfo } from "@/lib/ramadan";
import { fastingStore } from "@/stores/fasting-store";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
// Not under test here: the qaza make-up offer has its own suite.
jest.mock("@/components/ramadan/ramadan-make-up-offer", () => ({
  RamadanMakeUpOffer: () => null,
}));
jest.mock("@/lib/ramadan", () => {
  const actual = jest.requireActual("@/lib/ramadan");
  return { ...actual, getRamadanInfo: jest.fn(actual.getRamadanInfo) };
});

const RAMADAN_YEAR = 1448;
const ramadanInfoSpy = getRamadanInfo as jest.Mock;

/** Local wall-clock time on a given Ramadan day (the default location follows the device zone). */
function onRamadanDay(day: number, hours: number, minutes: number, seconds = 0): Date {
  const date = hijriToGregorian(RAMADAN_YEAR, 9, day);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes, seconds);
}

const TOTAL_DAYS = hijriMonthLength(RAMADAN_YEAR, 9);

async function renderScreen() {
  const view = await renderWithTheme(<RamadanScreen />);
  // The fasting log hydrates from storage.
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(async () => {
  resetExpoRouterMock();
  resetToastMock();
  ramadanInfoSpy.mockClear();
  await AsyncStorage.clear();
  fastingStore.setState({ days: {}, isReady: false, loadError: null });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("Ramadan screen clock (native)", () => {
  it("rolls over to the next Ramadan day at local midnight", async () => {
    jest.useFakeTimers({ now: onRamadanDay(15, 23, 59, 30) });
    await renderScreen();
    expect(screen.getAllByText(`Day 15 of ${TOTAL_DAYS}`).length).toBeGreaterThan(0);

    await advance(60_000);

    expect(screen.queryAllByText(`Day 15 of ${TOTAL_DAYS}`)).toHaveLength(0);
    expect(screen.getAllByText(`Day 16 of ${TOTAL_DAYS}`).length).toBeGreaterThan(0);
  });

  it("logs the new day, not the stale one, from Mark today fasted after the rollover", async () => {
    jest.useFakeTimers({ now: onRamadanDay(15, 23, 59, 30) });
    await renderScreen();
    await advance(60_000);

    await fireEvent.press(screen.getByLabelText("Mark today fasted"));

    const day16 = getLocalDateString(onRamadanDay(16, 0, 0));
    const day15 = getLocalDateString(onRamadanDay(15, 0, 0));
    expect(fastingStore.getState().days[day16]).toBe("fasted");
    expect(fastingStore.getState().days[day15]).toBeUndefined();
  });

  it("flips the countdown from Iftar to done on the minute tick", async () => {
    const { iftar } = getRamadanInfo(DEFAULT_LOCATION, onRamadanDay(15, 12, 0));
    // Four and a half minutes before Maghrib; five minute ticks later Iftar has passed.
    const start = new Date(iftar.getTime() - 4 * 60_000 - 30_000);
    jest.useFakeTimers({ now: start });
    await renderScreen();
    expect(screen.getByText(/^Iftar in /)).toBeTruthy();
    expect(screen.queryByText("Fast complete for today")).toBeNull();

    await advance(5 * 60_000);

    expect(screen.getByText("Fast complete for today")).toBeTruthy();
    expect(screen.queryByText(/^Iftar in /)).toBeNull();
  });

  it("computes the first paint from the real clock, not the web anchor", async () => {
    const now = onRamadanDay(10, 12, 0);
    jest.useFakeTimers({ now });
    await renderScreen();

    expect(ramadanInfoSpy.mock.calls[0]?.[1]).toEqual(now);
    expect(ramadanInfoSpy.mock.calls.some(([, at]) => at === WEB_HYDRATION_ANCHOR)).toBe(false);
  });
});

describe("Ramadan screen clock (web)", () => {
  let restorePlatform: () => void = () => {};

  beforeEach(() => {
    restorePlatform = setPlatform({ OS: "web" });
  });

  afterEach(() => restorePlatform());

  it("paints first from the fixed hydration anchor, then switches to the real date", async () => {
    // Outside Ramadan in real time; the anchor (1 Jan 2000) falls inside Ramadan 1420.
    const now = new Date(2026, 10, 30, 12, 0);
    jest.useFakeTimers({ now });
    await renderScreen();

    expect(ramadanInfoSpy.mock.calls[0]?.[1]).toBe(WEB_HYDRATION_ANCHOR);
    expect(ramadanInfoSpy.mock.calls.at(-1)?.[1]).toEqual(now);
    expect(screen.getByText("Fasting times and your fasting log")).toBeTruthy();
    expect(screen.queryByText(/^Day \d+ of \d+$/)).toBeNull();
  });
});
