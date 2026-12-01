import { act, fireEvent, screen } from "@testing-library/react-native";

import { Spacing } from "@/constants/theme";
import { appIconAppliesInBackground, nextSeasonalAppIcon, resolveAppIcon } from "@/lib/app-icon";
import { devicePreferencesStore } from "@/stores/device-preferences-store";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { resetSettingsStores } from "@/test-support/settings";
import { flattenStyle } from "@/test-support/style";

import { AppIconEditor } from "./app-icon-editor";

// Real resolution by default; individual tests pin today's / the next season.
jest.mock("@/lib/app-icon", () => {
  const actual = jest.requireActual("@/lib/app-icon");
  return {
    ...actual,
    resolveAppIcon: jest.fn(actual.resolveAppIcon),
    nextSeasonalAppIcon: jest.fn(actual.nextSeasonalAppIcon),
    appIconAppliesInBackground: jest.fn(actual.appIconAppliesInBackground),
  };
});

const mockedResolve = resolveAppIcon as jest.MockedFunction<typeof resolveAppIcon>;
const mockedNext = nextSeasonalAppIcon as jest.MockedFunction<typeof nextSeasonalAppIcon>;
const mockedBackground = appIconAppliesInBackground as jest.MockedFunction<
  typeof appIconAppliesInBackground
>;

/** Host views sized as one icon card column of `width`. */
const cardsOfWidth = (width: number) =>
  screen.container.queryAll(
    (node) => node.type === "View" && flattenStyle(node.props.style).width === width,
  );

const CHOICES = [
  "Seasonal",
  "Classic",
  "Ramadan",
  "Last ten nights",
  "Eid al-Fitr",
  "Dhul-Hijjah",
  "Eid al-Adha",
  "Islamic New Year",
  "Days of Ashura",
];

describe("AppIconEditor (NF-2.23b)", () => {
  beforeEach(async () => {
    await resetSettingsStores();
  });

  it("offers seasonal, classic and every seasonal icon — seasonal by default on iOS", async () => {
    await renderWithTheme(<AppIconEditor />);
    for (const name of CHOICES) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Seasonal" })).toBeSelected();
    // Either the icon showing now or the next season to come.
    expect(screen.getByText(/^(Showing now|Next): /)).toBeTruthy();
    expect(screen.getByText("iOS shows a short message whenever the icon changes.")).toBeTruthy();
  });

  it("stores a fixed icon on this device only", async () => {
    await renderWithTheme(<AppIconEditor />);
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Eid al-Adha" }));
    });
    expect(devicePreferencesStore.getState().prefs.appIcon).toBe("eidAdha");
    expect(screen.getByRole("button", { name: "Eid al-Adha" })).toBeSelected();
    expect(screen.queryByText(/^(Showing now|Next): /)).toBeNull();
  });

  describe("status and platform notes", () => {
    const onPlatform = usePlatformSwitch();

    afterEach(() => {
      const actual = jest.requireActual("@/lib/app-icon");
      mockedResolve.mockImplementation(actual.resolveAppIcon);
      mockedNext.mockImplementation(actual.nextSeasonalAppIcon);
      mockedBackground.mockImplementation(actual.appIconAppliesInBackground);
    });

    it("names the seasonal icon showing today", async () => {
      mockedResolve.mockReturnValue("ramadan");
      await renderWithTheme(<AppIconEditor />);
      expect(screen.getByText("Showing now: Ramadan")).toBeTruthy();
      expect(
        screen.getByText("Dates are calculated estimates — local moon-sighting may differ."),
      ).toBeTruthy();
    });

    it("names the next season and its start date when none shows today", async () => {
      mockedResolve.mockReturnValue(null);
      mockedNext.mockReturnValue({ id: "eidFitr", date: new Date(2027, 2, 10) });
      await renderWithTheme(<AppIconEditor />);
      // "en" formats day + long month as "March 10".
      expect(screen.getByText("Next: Eid al-Fitr from March 10")).toBeTruthy();
    });

    it("shows no status line when no season is coming up", async () => {
      mockedResolve.mockReturnValue(null);
      mockedNext.mockReturnValue(null);
      await renderWithTheme(<AppIconEditor />);
      expect(screen.queryByText(/^(Showing now|Next): /)).toBeNull();
      // The seasonal disclaimer still explains how dates are estimated.
      expect(screen.getByText(/^Dates are calculated estimates/)).toBeTruthy();
    });

    it("explains Android's apply-on-leave behaviour", async () => {
      mockedBackground.mockReturnValue(true);
      await renderWithTheme(<AppIconEditor />);
      expect(screen.getByText(/^The new icon appears after you leave the app\./)).toBeTruthy();
      expect(screen.queryByText("iOS shows a short message whenever the icon changes.")).toBeNull();
    });

    it("shows no platform note on the web", async () => {
      onPlatform({ OS: "web" });
      mockedBackground.mockReturnValue(false);
      await renderWithTheme(<AppIconEditor />);
      expect(screen.queryByText("iOS shows a short message whenever the icon changes.")).toBeNull();
      expect(screen.queryByText(/^The new icon appears after you leave the app/)).toBeNull();
    });
  });

  it("sizes the cards to fill the measured row", async () => {
    await renderWithTheme(<AppIconEditor />);
    const cards = cardsOfWidth(96);
    expect(cards).toHaveLength(9);

    const grid = cards[0]?.parent;
    if (!grid) throw new Error("grid not found");
    await act(async () => {
      await fireEvent(grid, "layout", { nativeEvent: { layout: { width: 400 } } });
    });

    const columns = Math.floor((400 + Spacing.two) / (96 + Spacing.two));
    const width = Math.floor((400 - Spacing.two * (columns - 1)) / columns);
    expect(cardsOfWidth(width)).toHaveLength(9);
    expect(cardsOfWidth(96)).toHaveLength(0);
  });
});
