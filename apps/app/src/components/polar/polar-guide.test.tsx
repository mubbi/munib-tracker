import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";

import PolarTimesScreen from "@/app/polar-times";
import { PolarTimesNote } from "@/components/polar/polar-times-note";
import { PrayerScheduleCard } from "@/components/prayer-schedule-card";
import type { ScheduleItem } from "@/hooks/use-home-hero";
import { SCREEN_DIFFERENCES } from "@/lib/fiqh/screen-differences";
import { POLAR_METHOD_KEYS } from "@/lib/prayer-times";
import { locationStore } from "@/stores/location-store";
import { buildHadithItem } from "@/test-support/fixtures/hadith";
import { MAKKAH_SET, TROMSO, tromsoWith } from "@/test-support/fixtures/high-latitude";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/seo/seo", () => ({ Seo: () => null }));

// The hadith comes from the cache-first Sahih Muslim collection; here a stand-in
// row built around the locator words (no hadith text lives in this suite).
const mockEnsureHadithItem = jest.fn();
jest.mock("@/lib/prayer-info", () => ({
  ...jest.requireActual("@/lib/prayer-info"),
  ensureHadithItem: (id: string) => mockEnsureHadithItem(id),
}));

const mockSetPolarMethod = jest.fn(async (polarMethod: string) => {
  locationStore.setState({
    location: { ...locationStore.getState().location, polarMethod } as never,
  });
});

const initial = locationStore.getState();

const STAND_IN = buildHadithItem({
  id: "muslim:7373",
  collection: "muslim",
  number: "7373",
  reference: "Sahih Muslim 7373",
  arabic: "قبل قلنا يا رسول الله فذلك مثال اقدروا له قدره بعد",
  english: "Earlier. A question was asked? He said: you must make an estimate of it. Later.",
});

function at(iso: string) {
  jest.useFakeTimers({ now: new Date(iso), doNotFake: ["nextTick", "setImmediate"] });
}

beforeEach(() => {
  resetExpoRouterMock();
  mockEnsureHadithItem.mockReset().mockResolvedValue(STAND_IN);
  mockSetPolarMethod.mockClear();
  locationStore.setState({ setPolarMethod: mockSetPolarMethod } as never);
});

afterEach(() => {
  jest.useRealTimers();
  locationStore.setState({ location: initial.location, setPolarMethod: initial.setPolarMethod });
});

describe("polar-regions guide", () => {
  it("midnight sun: says what is happening, what is missing and which method is in use", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    const today = within(screen.getByTestId("polar-today"));
    expect(today.getByText("Midnight sun")).toBeTruthy();
    expect(today.getByText("Tromsø, Norway")).toBeTruthy();
    expect(today.getByText(/The sun does not set here today/)).toBeTruthy();
    expect(
      today.getByText("Without a time of its own today: Fajr, Sunrise, Maghrib, Isha."),
    ).toBeTruthy();
    expect(today.getByText(/estimates from the method you chose \(Latitude 45°\)/)).toBeTruthy();
  });

  it("polar night: names the missing times", async () => {
    at("2026-12-15T11:00:00.000Z");
    locationStore.setState({ location: tromsoWith("unavailable") });
    await renderWithTheme(<PolarTimesScreen />);

    const today = within(screen.getByTestId("polar-today"));
    expect(today.getByText("Polar night")).toBeTruthy();
    expect(today.getByText("Without a time of its own today: Sunrise, Asr, Maghrib.")).toBeTruthy();
    expect(today.getByText("You chose no estimate, so these times show as —.")).toBeTruthy();
  });

  it("no true night: points at the high-latitude rule instead of an estimate", async () => {
    at("2026-06-21T10:00:00.000Z");
    locationStore.setState({ location: buildStoredLocation() });
    await renderWithTheme(<PolarTimesScreen />);

    const today = within(screen.getByTestId("polar-today"));
    expect(today.getByText("No true night")).toBeTruthy();
    expect(today.queryByText(/Without a time of its own/)).toBeNull();
    await fireEvent.press(today.getByText("High-latitude rule"));
    expect(mockRouter.push).toHaveBeenCalledWith(
      expect.stringContaining("focus=prayer-times.highLatitudeRule"),
    );
  });

  it("a normal place: nothing is estimated, and the methods agree", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: MAKKAH_SET });
    await renderWithTheme(<PolarTimesScreen />);

    expect(within(screen.getByTestId("polar-today")).getByText("All times occur")).toBeTruthy();
    expect(screen.getByText(/all methods show the same times/)).toBeTruthy();
    expect(screen.queryByText(/≈/)).toBeNull();
  });

  it("asks for a location before saying anything about the seeded default", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: { ...TROMSO, source: "default" } });
    await renderWithTheme(<PolarTimesScreen />);

    const today = within(screen.getByTestId("polar-today"));
    expect(today.getByText("Set your location to see what applies where you are.")).toBeTruthy();
    expect(today.queryByText("Midnight sun")).toBeNull();
  });

  it("shows the hadith passage from the dataset row, with its reference and a way to read it all", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    await waitFor(() => expect(screen.getByTestId("polar-hadith-arabic")).toBeTruthy());
    expect(mockEnsureHadithItem).toHaveBeenCalledWith("muslim:7373");
    // Only the located passage of the row is shown — never text of the app's own.
    expect(screen.getByTestId("polar-hadith-arabic").props.children).toBe(
      "… قلنا يا رسول الله فذلك مثال اقدروا له قدره …",
    );
    expect(screen.getByTestId("polar-hadith-meaning").props.children).toBe(
      "… A question was asked? He said: you must make an estimate of it.",
    );
    expect(screen.getByText("Sahih Muslim 2937, the Book of Tribulations")).toBeTruthy();

    await fireEvent.press(screen.getByText("Read the full hadith"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/hadith/[collection]",
      params: { collection: "muslim", q: "Sahih Muslim 7373" },
    });
  });

  it("shows no excerpt when the dataset text cannot be located, only the way to the hadith", async () => {
    at("2026-06-19T10:00:00.000Z");
    mockEnsureHadithItem.mockResolvedValue(
      buildHadithItem({ id: "muslim:7373", arabic: "نص آخر", english: "Other text." }),
    );
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    await waitFor(() =>
      expect(
        screen.getByText(
          "The passage could not be shown here. Open the full hadith in the library.",
        ),
      ).toBeTruthy(),
    );
    expect(screen.queryByTestId("polar-hadith-arabic")).toBeNull();
    expect(screen.getByText("Read the full hadith")).toBeTruthy();
  });

  it("puts the four schools side by side with their citations", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    expect(SCREEN_DIFFERENCES["/polar-times"]).toEqual(["isha.noTime"]);
    expect(screen.getByText("When the time of Isha never enters")).toBeTruthy();
    for (const school of ["hanafi", "shafii", "maliki", "hanbali"]) {
      expect(screen.getByTestId(`ruling-compare-${school}`)).toBeTruthy();
    }
    // The Hanafi cell presents both authenticated positions, not one ruling.
    const hanafi = within(screen.getByTestId("ruling-compare-hanafi"));
    expect(
      hanafi.getByText(/Two positions.*al-Burhan al-Kabir.*al-Baqqali.*1\/362–366/),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId("ruling-compare-maliki")).getByText(/We found no separate ruling/),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId("ruling-compare-hanbali")).getByText(/We found no explicit text/),
    ).toBeTruthy();
  });

  it("lists the councils with decision numbers and years", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    const councils = within(screen.getByTestId("polar-councils"));
    expect(councils.getByText(/decision 6, 9th session \(1406 AH\)/)).toBeTruthy();
    expect(councils.getByText(/decision 3, 5th session \(1402 AH \/ 1982\)/)).toBeTruthy();
    expect(councils.getByText(/decision 61 \(1398 AH\).*fatwa 2769/)).toBeTruthy();
    expect(councils.getByText(/decision 2\/12 \(Dublin, 1424 AH\)/)).toBeTruthy();
  });

  it("shows each method with today's times and lets the user pick one", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    for (const method of POLAR_METHOD_KEYS) {
      expect(screen.getByTestId(`polar-method-${method}`)).toBeTruthy();
    }
    const chosen = within(screen.getByTestId("polar-method-latitude45"));
    expect(chosen.getByText("Selected")).toBeTruthy();
    expect(chosen.queryByText("Use this method")).toBeNull();
    // Estimated times are marked; Dhuhr on the same meridian is the place's own.
    expect(chosen.getAllByText(/^≈\d{1,2}:\d{2}/).length).toBe(5);
    expect(chosen.getByLabelText(/^Fajr at .* \(estimated\)$/)).toBeTruthy();
    expect(chosen.getByLabelText(/^Dhuhr at \d{1,2}:\d{2}( [AP]M)?$/)).toBeTruthy();

    const none = within(screen.getByTestId("polar-method-unavailable"));
    expect(none.getAllByText("—").length).toBe(4);
    expect(none.getByLabelText("Maghrib: does not occur")).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId("polar-method-nearestLatitude")).getByText("Use this method"),
    );
    expect(mockSetPolarMethod).toHaveBeenCalledWith("nearestLatitude");
    await waitFor(() =>
      expect(
        within(screen.getByTestId("polar-method-nearestLatitude")).getByText("Selected"),
      ).toBeTruthy(),
    );
  });

  it("recommends the local masjid and says it is not a fatwa", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(<PolarTimesScreen />);

    const masjid = within(screen.getByTestId("polar-masjid"));
    expect(masjid.getByText("Follow your local masjid")).toBeTruthy();
    expect(masjid.getByText(/follow it\. .*it is not a fatwa\./)).toBeTruthy();
    expect(screen.getByText(/never marks a Salah as missed automatically/)).toBeTruthy();
    expect(screen.getByText("For your own situation, consult a qualified scholar.")).toBeTruthy();
  });
});

describe("PolarTimesNote", () => {
  it.each([
    ["latitude45", "2026-06-19T10:00:00.000Z", "Midnight sun", /Times marked ≈ are estimates/],
    ["unavailable", "2026-06-19T10:00:00.000Z", "Midnight sun", /show as —/],
    ["nearestDay", "2026-12-15T11:00:00.000Z", "Polar night", /Times marked ≈ are estimates/],
    ["unavailable", "2026-12-15T11:00:00.000Z", "Polar night", /show as —/],
  ] as const)("%s at %s: %s", async (method, now, title, body) => {
    at(now);
    locationStore.setState({ location: tromsoWith(method) });
    await renderWithTheme(<PolarTimesNote />);

    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
    await fireEvent.press(screen.getByText("How these times are worked out"));
    expect(mockRouter.push).toHaveBeenCalledWith("/polar-times");
  });

  it("no true night: refers to the high-latitude rule", async () => {
    at("2026-06-21T10:00:00.000Z");
    locationStore.setState({ location: buildStoredLocation() });
    await renderWithTheme(<PolarTimesNote />);

    expect(screen.getByText("No true night")).toBeTruthy();
    expect(screen.getByText(/Those times follow your high-latitude rule/)).toBeTruthy();
  });

  it.each([
    ["a normal day", MAKKAH_SET],
    ["the seeded default", { ...TROMSO, source: "default" as const }],
  ])("renders nothing on %s", async (_name, location) => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location });
    await renderWithTheme(<PolarTimesNote />);
    expect(screen.queryByTestId("polar-times-note")).toBeNull();
  });
});

describe("schedule card", () => {
  const row = (overrides: Partial<ScheduleItem>): ScheduleItem => ({
    id: "asr",
    name: "Asr",
    time: "16:55",
    kind: "obligatory",
    active: false,
    status: "upcoming",
    atMs: Date.parse("2026-06-19T14:55:00.000Z"),
    ...overrides,
  });

  it("labels an estimated time and says so to screen readers", async () => {
    at("2026-06-19T10:00:00.000Z");
    locationStore.setState({ location: tromsoWith("latitude45") });
    await renderWithTheme(
      <PrayerScheduleCard
        schedule={[
          row({ id: "dhuhr", name: "Dhuhr", time: "12:47", active: true, status: "active" }),
          row({ estimated: true }),
        ]}
        nextIn="in 2h"
        nextScheduleId="asr"
      />,
    );

    expect(screen.getAllByTestId("schedule-estimated")).toHaveLength(1);
    expect(screen.getByText("Estimated")).toBeTruthy();
    expect(screen.getByLabelText(/Asr at 16:55 \(estimated\)/)).toBeTruthy();
    expect(screen.getByLabelText(/Dhuhr.*12:47/).props.accessibilityLabel).not.toContain(
      "estimated",
    );
    // The inline note sits in the card on an affected day.
    expect(screen.getByTestId("polar-times-note")).toBeTruthy();
  });
});
