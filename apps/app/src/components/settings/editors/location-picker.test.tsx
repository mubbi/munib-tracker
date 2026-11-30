import { act, fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import en from "@/i18n/en.json";
import { type LocationSearchResult, searchLocations } from "@/lib/location";
import { canOpenAppSettings, openAppSettings } from "@/lib/quran-companion/open-app-settings";
import { runSideEffects } from "@/lib/settings/side-effects";
import { type LocationState, locationStore } from "@/stores/location-store";
import { deferred } from "@/test-support/async";
import { buildLocationSearchResult, buildStoredLocation } from "@/test-support/fixtures/location";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { LocationPicker } from "./location-picker";

jest.mock("@/lib/location", () => ({
  ...jest.requireActual("@/lib/location"),
  searchLocations: jest.fn(),
}));
jest.mock("@/lib/settings/side-effects", () => ({
  runSideEffects: jest.fn(async () => undefined),
}));
jest.mock("@/lib/quran-companion/open-app-settings", () => ({
  canOpenAppSettings: jest.fn(() => true),
  openAppSettings: jest.fn(async () => true),
}));

const L = en.location;
const original = locationStore.getState();
const mockRequest = jest.fn<Promise<void>, []>();
const mockSetManual = jest.fn<Promise<void>, [LocationSearchResult]>(async () => undefined);

function seed(state: Partial<LocationState> = {}) {
  locationStore.setState({
    location: buildStoredLocation(),
    status: "ready",
    requestDeviceLocation: mockRequest,
    setManualLocation: mockSetManual,
    ...state,
  });
}

/** Requesting a fix ends in `status`. */
function fixEndsIn(status: LocationState["status"]) {
  mockRequest.mockImplementation(async () => {
    locationStore.setState({ status });
  });
}

async function typeQuery(text: string) {
  await fireEvent.changeText(screen.getByPlaceholderText(L.searchPlaceholder), text);
}

async function flushDebounce() {
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
}

const KARACHI = buildLocationSearchResult({ admin: "Sindh" });
const LAHORE = buildLocationSearchResult({
  id: "lahore",
  name: "Lahore",
  label: "Lahore",
  country: undefined,
});

beforeEach(() => {
  jest.useFakeTimers();
  seed();
  mockRequest.mockReset();
  mockSetManual.mockClear();
  jest.mocked(searchLocations).mockReset();
  jest.mocked(searchLocations).mockResolvedValue([]);
  jest.mocked(runSideEffects).mockClear();
  jest.mocked(canOpenAppSettings).mockReturnValue(true);
  jest.mocked(openAppSettings).mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  locationStore.setState(original);
});

describe("LocationPicker — current place", () => {
  it.each([
    ["device", L.gpsBadge],
    ["manual", L.manualBadge],
    ["default", L.defaultBadge],
  ] as const)("labels a %s location as %s", async (source, badge) => {
    seed({ location: buildStoredLocation({ source }) });
    await renderWithTheme(<LocationPicker />);

    expect(screen.getByText("London, United Kingdom")).toBeTruthy();
    expect(screen.getByText(L.currentTitle)).toBeTruthy();
    expect(screen.getByText(badge)).toBeTruthy();
    expect(screen.getByText(L.hint)).toBeTruthy();
  });

  it("shows a busy button while a fix is in flight", async () => {
    seed({ status: "loading" });
    await renderWithTheme(<LocationPicker />);

    expect(screen.getByText(L.locating)).toBeTruthy();
    expect(screen.queryByText(L.useCurrent)).toBeNull();
  });

  it("refreshes Salah times after a successful fix", async () => {
    fixEndsIn("ready");
    await renderWithTheme(<LocationPicker />);

    await fireEvent.press(screen.getByRole("button", { name: L.useCurrent }));

    expect(mockRequest).toHaveBeenCalled();
    expect(runSideEffects).toHaveBeenCalledWith(["refresh-prayer-times"]);
    expect(screen.queryByText(L.permissionDeniedTitle)).toBeNull();
  });

  it("offers Open Settings when access is denied", async () => {
    fixEndsIn("denied");
    await renderWithTheme(<LocationPicker />);

    await fireEvent.press(screen.getByRole("button", { name: L.useCurrent }));

    expect(screen.getByText(L.permissionDeniedTitle)).toBeTruthy();
    expect(screen.getByText(L.permissionDeniedBody)).toBeTruthy();
    expect(runSideEffects).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: L.openSettings }));
    expect(openAppSettings).toHaveBeenCalled();
  });

  it("shows the denied note without a Settings link where the OS page can't open", async () => {
    jest.mocked(canOpenAppSettings).mockReturnValue(false);
    fixEndsIn("denied");
    await renderWithTheme(<LocationPicker />);

    await fireEvent.press(screen.getByRole("button", { name: L.useCurrent }));

    expect(screen.getByText(L.permissionDeniedTitle)).toBeTruthy();
    expect(screen.queryByRole("button", { name: L.openSettings })).toBeNull();
  });

  it("offers a retry when the fix fails, and clears the error once it works", async () => {
    fixEndsIn("error");
    await renderWithTheme(<LocationPicker />);

    await fireEvent.press(screen.getByRole("button", { name: L.useCurrent }));
    expect(screen.getByText(L.deviceErrorBody)).toBeTruthy();

    fixEndsIn("ready");
    await fireEvent.press(screen.getByRole("button", { name: en.common.tryAgain }));

    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(L.deviceErrorBody)).toBeNull();
    expect(runSideEffects).toHaveBeenCalledWith(["refresh-prayer-times"]);
  });
});

describe("LocationPicker — city search", () => {
  it("waits for two letters before searching", async () => {
    await renderWithTheme(<LocationPicker />);

    await typeQuery(" k ");
    await flushDebounce();

    expect(searchLocations).not.toHaveBeenCalled();
    expect(screen.getByText(L.hint)).toBeTruthy();
  });

  it("debounces, shows results with their region, and marks the current place", async () => {
    seed({ location: buildStoredLocation({ label: "Lahore" }) });
    jest.mocked(searchLocations).mockResolvedValue([KARACHI, LAHORE]);
    await renderWithTheme(<LocationPicker />);

    await typeQuery("  ka ");
    expect(searchLocations).not.toHaveBeenCalled();
    await flushDebounce();

    expect(jest.mocked(searchLocations).mock.lastCall?.slice(0, 2)).toEqual(["ka", "en"]);
    expect(screen.getByText("Sindh, Pakistan")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lahore" }).props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    expect(
      screen.getByRole("button", { name: "Karachi, Pakistan" }).props.accessibilityState,
    ).toEqual(expect.objectContaining({ selected: false }));
    expect(screen.queryByText(L.hint)).toBeNull();
  });

  it("explains when nothing matches", async () => {
    await renderWithTheme(<LocationPicker />);

    await typeQuery("zzzz");
    await flushDebounce();

    expect(screen.getByText(L.noResultsTitle)).toBeTruthy();
    expect(screen.getByText(L.noResultsDesc)).toBeTruthy();
  });

  it("saves a picked city, clears the search and refreshes Salah times", async () => {
    jest.mocked(searchLocations).mockResolvedValue([KARACHI]);
    await renderWithTheme(<LocationPicker />);
    await typeQuery("kar");
    await flushDebounce();

    await fireEvent.press(screen.getByRole("button", { name: "Karachi, Pakistan" }));

    expect(mockSetManual).toHaveBeenCalledWith(KARACHI);
    expect(runSideEffects).toHaveBeenCalledWith(["refresh-prayer-times"]);
    expect(screen.getByPlaceholderText(L.searchPlaceholder).props.value).toBe("");
    expect(screen.queryByText("Sindh, Pakistan")).toBeNull();
  });

  it("drops a stale answer when the query changed meanwhile", async () => {
    const first = deferred<LocationSearchResult[]>();
    jest.mocked(searchLocations).mockReturnValueOnce(first.promise);
    jest.mocked(searchLocations).mockResolvedValueOnce([LAHORE]);
    await renderWithTheme(<LocationPicker />);

    await typeQuery("ka");
    await flushDebounce();
    const signal = jest.mocked(searchLocations).mock.calls[0][2] as AbortSignal;
    await typeQuery("lah");
    expect(signal.aborted).toBe(true);

    await act(async () => first.resolve([KARACHI]));
    expect(screen.queryByText("Sindh, Pakistan")).toBeNull();

    await flushDebounce();
    expect(screen.getByRole("button", { name: "Lahore" })).toBeTruthy();
  });

  it.each([
    ["fr-CA", "fr"],
    ["ar", "en"],
    [undefined, "en"],
  ])("asks the geocoder in a language it knows (UI %s → %s)", async (language, expected) => {
    const previous = i18n.language;
    (i18n as { language: string | undefined }).language = language;
    try {
      await renderWithTheme(<LocationPicker />);
      await typeQuery("paris");
      await flushDebounce();
    } finally {
      (i18n as { language: string | undefined }).language = previous;
    }

    expect(jest.mocked(searchLocations).mock.lastCall?.[1]).toBe(expected);
  });
});

describe("LocationPicker on TV", () => {
  usePlatform({ isTV: true });

  it("has no GPS button and uses the TV hint and focus-sized rows", async () => {
    jest.mocked(searchLocations).mockResolvedValue([KARACHI]);
    await renderWithTheme(<LocationPicker />);

    expect(screen.queryByText(L.useCurrent)).toBeNull();
    expect(screen.getByText(L.hintTv)).toBeTruthy();

    await typeQuery("kar");
    await flushDebounce();
    expect(screen.getByRole("button", { name: "Karachi, Pakistan" })).toBeTruthy();
  });
});
