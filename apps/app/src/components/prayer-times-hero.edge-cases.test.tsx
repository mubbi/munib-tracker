import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { MoonPhaseSheet } from "@/components/moon-phase-sheet";
import { type PrayerTime, PrayerTimesHero } from "@/components/prayer-times-hero";
import { Brand, withAlpha } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { skyPalette } from "@/lib/sky";
import { lastProps } from "@/test-support/mock-calls";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

// Unlike `prayer-times-hero.test.tsx`, React.lazy stays real here so the moon sheet's
// lazy `import()` (rewritten to `require` under Jest) actually loads the module.
jest.mock("@/components/moon-phase-sheet", () => ({ MoonPhaseSheet: jest.fn(() => null) }));
jest.mock("@/components/weather/hero-weather-effects", () => ({ HeroWeatherEffects: () => null }));
jest.mock("@/components/ui/glass-surface", () => ({
  ...require("@/test-support/mocks/glass-surface").glassSurfaceMock,
  GlassControl: ({ children }: { children: unknown }) => children,
}));

const PRAYERS: PrayerTime[] = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"].map((name, index) => ({
  name,
  time: `${String(5 + index * 3).padStart(2, "0")}:00`,
  icon: "sun.max",
}));

type Props = Parameters<typeof PrayerTimesHero>[0];

const renderHero = (props: Partial<Props> = {}) =>
  renderWithTheme(
    <PrayerTimesHero
      location="London"
      displayDates={{ primary: "Monday 6 July", secondary: "21 Muharram 1448" }}
      currentTime="14:05"
      countdown="Asr is 2 hr away"
      prayers={PRAYERS}
      activeIndex={1}
      topInset={20}
      sky={skyPalette("noon")}
      now={new Date(2026, 6, 6, 14, 5)}
      moonLabel="Waxing gibbous"
      celestial={{ body: "sun", x: 30, y: 30 }}
      dayProgress={0.5}
      {...props}
    />,
  );

/** `tintColor` of every SymbolView inside the mark cell. */
const markCellTints = () =>
  screen
    .getByTestId("hero-mark-cell")
    .queryAll((node) => typeof node.props.tintColor === "string")
    .map((node) => node.props.tintColor as string);

describe("PrayerTimesHero moon sheet (lazy)", () => {
  it("loads the moon phase sheet on demand", async () => {
    await renderHero();
    await fireEvent.press(screen.getByLabelText(/Monday 6 July\. 21 Muharram 1448/));
    await waitFor(() => expect(lastProps(jest.mocked(MoonPhaseSheet)).visible).toBe(true));
  });
});

describe("PrayerTimesHero mark cell", () => {
  it("shows a check in the accent once the Salah is marked", async () => {
    const sky = skyPalette("noon");
    await renderHero({ markIndex: 2, onMarkPress: jest.fn(), markCompleted: true, sky });
    expect(markCellTints()).toContain(sky.accent);
  });

  it("shows an open circle while the Salah is unmarked", async () => {
    await renderHero({ markIndex: 2, onMarkPress: jest.fn() });
    expect(markCellTints()).toContain(Brand.heroText);
  });

  it("outlines a mark cell that is not the current prayer", async () => {
    await renderHero({ markIndex: 2, onMarkPress: jest.fn() });
    expect(flattenStyle(screen.getByTestId("hero-mark-cell").props.style).borderColor).toBe(
      Brand.onHeroStrongSurface,
    );
  });

  it("falls back to an empty status in the mark label", async () => {
    await renderHero({ markIndex: 2, onMarkPress: jest.fn() });
    expect(screen.getByRole("button", { name: /^Asr, 11:00,/ })).toBeTruthy();
  });

  it("strips an alpha suffix from the sky accent before tinting the active cell", async () => {
    const sky = { ...skyPalette("noon"), accent: "#AABBCCDD" };
    await renderHero({ markIndex: 1, onMarkPress: jest.fn(), sky });
    expect(flattenStyle(screen.getByTestId("hero-mark-cell").props.style).borderColor).toBe(
      withAlpha("#AABBCC", 0.7),
    );
  });
});

describe("PrayerTimesHero iqamah countdown", () => {
  it("adds the iqamah line to the clock and its label", async () => {
    await renderHero({ iqamahCountdown: "Iqamah in 10 min" });
    expect(screen.getByLabelText("14:05, Asr is 2 hr away. Iqamah in 10 min")).toBeTruthy();
    expect(flattenStyle(screen.getByText("Iqamah in 10 min").props.style).fontSize).toBe(13);
  });
});

describe("PrayerTimesHero on TV (edge cases)", () => {
  usePlatform({ isTV: true });

  it("renders the weather, iqamah line and a large mark glyph", async () => {
    await renderHero({
      weatherSummary: "22° · Sunny",
      iqamahCountdown: "Iqamah in 10 min",
      markIndex: 2,
      onMarkPress: jest.fn(),
    });
    // TV type scale: the iqamah line and the weather summary grow past their phone sizes.
    expect(flattenStyle(screen.getByText("Iqamah in 10 min").props.style).fontSize).toBe(20);
    expect(flattenStyle(screen.getByText("22° · Sunny").props.style).fontSize).toBe(
      TvLayout.bodyFontSize,
    );
    expect(markCellTints()).toContain(Brand.heroText);
  });
});
