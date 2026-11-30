import { act, fireEvent, screen } from "@testing-library/react-native";
import { BackHandler, Text } from "react-native";

import { useAppIconOffer } from "@/components/app-icon/app-icon-offer-card";
import { useCoachHomeCard } from "@/components/coach/coach-home-card";
import { useShowMadhhabPromptCard } from "@/components/fiqh/madhhab-prompt-card";
import { HomeBelowFold, type HomeBelowFoldProps } from "@/components/home-below-fold";
import { QazaSummaryCard } from "@/components/qaza-summary-card";
import { useQuranRevisionHomeDue } from "@/components/quran-revision-home-card";
import { useRawatibHomeVisible } from "@/components/rawatib/rawatib-home-card";
import { useSeasonalBanner } from "@/components/seasonal/use-seasonal-banner";
import { useSeasonalHomeCards } from "@/components/seasonal/use-seasonal-home-cards";
import { SeasonalThemeBanner } from "@/components/seasonal-theme-banner";
import { useFamilyTiesDueCount, useMuhasabahHomeCard } from "@/components/self-review/home-cards";
import { useShowUmrahHomeCard } from "@/components/umrah/umrah-home-card";
import { useShareContentCard } from "@/hooks/use-share-content-card";
import en from "@/i18n/en.json";
import { getRamadanInfo } from "@/lib/ramadan";
import { continueStore } from "@/stores/continue-store";
import { locationStore } from "@/stores/location-store";
import { __resetSeasonalBannerStore, seasonalBannerStore } from "@/stores/seasonal-banner-store";
import { buildContinueActivity } from "@/test-support/fixtures/continue";
import { buildKhatmPlan } from "@/test-support/fixtures/khatm";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { buildQazaCounter } from "@/test-support/fixtures/qaza";
import { seedKhatm } from "@/test-support/khatm-store";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { pressWebKey, resetWebKeyHandlerMock } from "@/test-support/mocks/web-key-handler";
import { usePlatform } from "@/test-support/platform";
import { setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

/**
 * Text stub for a card (renders its name) that still records its props. A function
 * declaration so it is hoisted above the `jest.mock` factories that use it.
 */
function mockTextCard(label: string) {
  return jest.fn(() => {
    const { Text: T } = require("react-native");
    const { createElement } = require("react");
    return createElement(T, null, label);
  });
}

let mockFocused = true;
jest.mock("expo-router", () => ({
  ...require("@/test-support/mocks/expo-router").expoRouterMock,
  useIsFocused: () => mockFocused,
}));
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/hooks/use-web-key-handler", () => ({
  ...jest.requireActual("@/hooks/use-web-key-handler"),
  useWebScreenKeyHandler: require("@/test-support/mocks/web-key-handler").webKeyHandlerMock
    .useWebScreenKeyHandler,
}));
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock("@/components/acceptance-hour-goal-reminder", () => ({
  useAcceptanceHourGoalReminder: () => null,
  useAcceptanceHourActive: () => false,
}));
jest.mock("@/components/friday-goal-reminder", () => ({ useFridayGoalReminder: () => null }));
jest.mock("@/components/white-days-goal-reminder", () => ({
  useWhiteDaysGoalReminder: () => null,
}));
jest.mock("@/components/khatm-goal-reminder", () => ({ useKhatmGoalReminder: () => null }));
jest.mock("@/components/fasting/voluntary-fast-goal-reminder", () => ({
  useVoluntaryFastGoalReminder: () => null,
}));
jest.mock("@/components/continue-card", () => ({ ContinueCard: mockTextCard("continue-card") }));
jest.mock("@/components/default-location-banner", () => ({
  DefaultLocationBanner: mockTextCard("location-banner"),
}));
jest.mock("@/components/onboarding/pending-onboarding-notice", () => ({
  PendingOnboardingCallout: mockTextCard("pending-setup-callout"),
}));
jest.mock("@/lib/onboarding/deferred-onboarding", () => ({
  useOnboardingPending: jest.fn(() => false),
}));
jest.mock("@/components/devotion-achievement-summary", () => ({
  DevotionAchievementSummary: () => null,
}));
jest.mock("@/components/excused-day-picker", () => ({ ExcusedDayCompact: () => null }));
jest.mock("@/components/khatm-card", () => ({ KhatmCard: mockTextCard("khatm-card") }));
jest.mock("@/components/knowledge-flash-card", () => ({
  KnowledgeFlashCard: mockTextCard("knowledge-card"),
}));
jest.mock("@/components/pwa/ios-pwa-install-banner", () => ({ IosPwaInstallBanner: () => null }));
jest.mock("@/components/qaza-summary-card", () => ({ QazaSummaryCard: mockTextCard("qaza-card") }));
jest.mock("@/components/ramadan-card", () => ({ RamadanCard: mockTextCard("ramadan-card") }));
jest.mock("@/components/seasonal-theme-banner", () => ({
  SeasonalThemeBanner: mockTextCard("seasonal-banner"),
}));
jest.mock("@/components/seasonal/use-seasonal-banner", () => ({
  useSeasonalBanner: jest.fn(() => null),
}));
jest.mock("@/components/app-icon/app-icon-offer-card", () => ({
  AppIconOfferCard: mockTextCard("app-icon-offer"),
  useAppIconOffer: jest.fn(() => null),
}));
jest.mock("@/components/fiqh/madhhab-prompt-card", () => ({
  MadhhabPromptCard: mockTextCard("madhhab-card"),
  useShowMadhhabPromptCard: jest.fn(() => false),
}));
jest.mock("@/components/umrah/umrah-home-card", () => ({
  UmrahHomeCard: mockTextCard("umrah-card"),
  useShowUmrahHomeCard: jest.fn(() => false),
}));
jest.mock("@/components/seasonal/use-seasonal-home-cards", () => ({
  useSeasonalHomeCards: jest.fn(() => ({ showDhulHijjah: false, showHabits: false })),
}));
jest.mock("@/components/dhul-hijjah/dhul-hijjah-home-card", () => ({
  DhulHijjahHomeCard: mockTextCard("dhul-hijjah-card"),
}));
jest.mock("@/components/sunnah-habits/sunnah-habits-section", () => ({
  SunnahHabitsSection: mockTextCard("habits-card"),
}));
jest.mock("@/components/quran-revision-home-card", () => ({
  QuranRevisionHomeCard: mockTextCard("revision-card"),
  useQuranRevisionHomeDue: jest.fn(() => 0),
}));
jest.mock("@/components/self-review/home-cards", () => ({
  MUHASABAH_HOME_MODULE: "muhasabah",
  FAMILY_TIES_HOME_MODULE: "family-ties-due",
  MuhasabahHomeCard: mockTextCard("muhasabah-card"),
  FamilyTiesHomeCard: mockTextCard("family-ties-card"),
  useMuhasabahHomeCard: jest.fn(() => null),
  useFamilyTiesDueCount: jest.fn(() => null),
}));
jest.mock("@/components/coach/coach-home-card", () => ({
  COACH_HOME_MODULE: "weekly-coach",
  CoachHomeCard: mockTextCard("coach-card"),
  useCoachHomeCard: jest.fn(() => null),
}));
jest.mock("@/components/rawatib/rawatib-home-card", () => ({
  RawatibHomeCard: mockTextCard("rawatib-card"),
  useRawatibHomeVisible: jest.fn(() => false),
}));
jest.mock("@/components/prayer-schedule-card", () => ({ PrayerScheduleCard: jest.fn(() => null) }));
jest.mock("@/hooks/use-weekly-report", () => ({ useWeeklyReport: jest.fn() }));
jest.mock("@/features/reviews/hooks/useReviewRouteTrigger", () => ({
  useReviewRouteTrigger: jest.fn(),
}));
jest.mock("@/features/reviews/hooks/useReviewStreakTrigger", () => ({
  useReviewStreakTrigger: jest.fn(),
}));
jest.mock("@/stores/new-features-store", () => ({
  useEnsureNewFeaturesLoaded: jest.fn(),
  useNewFeatureIds: () => new Set<string>(),
}));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: jest.fn(),
}));
jest.mock("@/lib/ramadan", () => ({
  ...jest.requireActual("@/lib/ramadan"),
  getRamadanInfo: jest.fn(() => ({ isRamadan: false })),
}));

const PROPS: HomeBelowFoldProps = {
  schedule: [],
  nextIn: "in 1h",
  nextScheduleId: "asr",
  scheduleDateLabel: "Monday 6 July",
  scheduleLocationLabel: "London",
};

const initialLocation = locationStore.getState().location;

const summary = (overrides: Record<string, number> = {}) =>
  seedTrackerStore({
    summary: {
      date: "2026-07-06",
      salahCompleted: 0,
      salahTotal: 5,
      zikrCompleted: 0,
      zikrTotal: 3,
      qazaRemaining: 0,
      qazaTargetToday: 0,
      qazaCompletedToday: 0,
      streakDays: 0,
      ...overrides,
    },
  });

const renderFold = (props: Partial<HomeBelowFoldProps> = {}) =>
  renderWithTheme(<HomeBelowFold {...PROPS} {...props} />);

/** Every optional / contextual card the home can show, switched on. */
async function showEveryCard() {
  jest.mocked(getRamadanInfo).mockReturnValue({ isRamadan: true } as never);
  jest.mocked(useShowUmrahHomeCard).mockReturnValue(true);
  jest.mocked(useSeasonalHomeCards).mockReturnValue({ showDhulHijjah: true, showHabits: true });
  jest.mocked(useQuranRevisionHomeDue).mockReturnValue(4);
  jest.mocked(useMuhasabahHomeCard).mockReturnValue({ kind: "evening" } as never);
  jest.mocked(useFamilyTiesDueCount).mockReturnValue(2);
  jest.mocked(useCoachHomeCard).mockReturnValue({ week: "2026-W27" } as never);
  jest.mocked(useRawatibHomeVisible).mockReturnValue(true);
  jest.mocked(useShowMadhhabPromptCard).mockReturnValue(true);
  jest.mocked(useAppIconOffer).mockReturnValue({ season: "ramadan" } as never);
  await seedKhatm({ plan: buildKhatmPlan(), ayahsRead: 0 });
  continueStore.setState({ activity: buildContinueActivity() });
}

const CONTEXTUAL = [
  "ramadan-card",
  "umrah-card",
  "dhul-hijjah-card",
  "khatm-card",
  "revision-card",
  "habits-card",
  "muhasabah-card",
  "family-ties-card",
  "coach-card",
];

beforeEach(async () => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetWebKeyHandlerMock();
  mockFocused = true;
  jest.mocked(useShareContentCard).mockReturnValue({
    share: jest.fn(async () => {}),
    isSharing: () => false,
    isGesturePending: () => false,
    SnapshotHost: null,
  } as never);
  locationStore.setState({ location: buildStoredLocation() });
  await seedKhatm({ plan: null });
  continueStore.setState({ activity: null });
  await summary();
});

afterEach(async () => {
  jest.mocked(getRamadanInfo).mockReturnValue({ isRamadan: false } as never);
  jest.mocked(useShowUmrahHomeCard).mockReturnValue(false);
  jest.mocked(useSeasonalHomeCards).mockReturnValue({ showDhulHijjah: false, showHabits: false });
  jest.mocked(useQuranRevisionHomeDue).mockReturnValue(0);
  jest.mocked(useMuhasabahHomeCard).mockReturnValue(null);
  jest.mocked(useFamilyTiesDueCount).mockReturnValue(null);
  jest.mocked(useCoachHomeCard).mockReturnValue(null);
  jest.mocked(useRawatibHomeVisible).mockReturnValue(false);
  jest.mocked(useShowMadhhabPromptCard).mockReturnValue(false);
  jest.mocked(useAppIconOffer).mockReturnValue(null);
  jest.mocked(useSeasonalBanner).mockReturnValue(null);
  restoreTrackerStore();
  resetMockWindowSize();
  locationStore.setState({ location: initialLocation });
  await setPreferences();
});

describe("HomeBelowFold contextual cards on phones", () => {
  it("shows the first three and folds the rest under More for today", async () => {
    await showEveryCard();
    await renderFold();

    for (const label of CONTEXTUAL.slice(0, 3)) expect(screen.getByText(label)).toBeTruthy();
    for (const label of CONTEXTUAL.slice(3)) expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText("madhhab-card")).toBeTruthy();
    expect(screen.getByText("app-icon-offer")).toBeTruthy();

    await fireEvent.press(screen.getByText("More for today (6)"));

    for (const label of CONTEXTUAL) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText("More for today (6)")).toBeNull();
    // Rawatib progress lives in the dashboard aside only.
    expect(screen.queryByText("rawatib-card")).toBeNull();
  });

  it("keeps three or fewer cards unfolded", async () => {
    jest.mocked(useShowUmrahHomeCard).mockReturnValue(true);
    jest.mocked(useCoachHomeCard).mockReturnValue({ week: "2026-W27" } as never);
    await renderFold();

    expect(screen.getByText("umrah-card")).toBeTruthy();
    expect(screen.getByText("coach-card")).toBeTruthy();
    expect(screen.queryByText(/^More for today/)).toBeNull();
  });

  it("hides the madhhab prompt while setup is deferred", async () => {
    const { useOnboardingPending } = jest.requireMock("@/lib/onboarding/deferred-onboarding") as {
      useOnboardingPending: jest.Mock;
    };
    useOnboardingPending.mockReturnValue(true);
    jest.mocked(useShowMadhhabPromptCard).mockReturnValue(true);
    try {
      await renderFold();
      expect(screen.getByText("pending-setup-callout")).toBeTruthy();
      expect(screen.queryByText("madhhab-card")).toBeNull();
    } finally {
      useOnboardingPending.mockReturnValue(false);
    }
  });

  it("opens the Qaza screen from its card", async () => {
    await seedTrackerStore({ qazaCounters: [buildQazaCounter({ remaining: 4 })] });
    await renderFold();

    const { onPress } = lastProps(QazaSummaryCard as never) as { onPress: () => void };
    onPress();
    expect(mockRouter.push).toHaveBeenCalledWith("/qaza");
  });
});

describe("HomeBelowFold contextual cards on TV", () => {
  usePlatform({ isTV: true });

  it("shows every card without a More for today toggle", async () => {
    await showEveryCard();
    await renderFold();

    for (const label of CONTEXTUAL) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText(/^More for today/)).toBeNull();
  });
});

describe("HomeBelowFold dashboard aside", () => {
  it("lists every applicable card beside the hero", async () => {
    setMockWindowSize(1300);
    await showEveryCard();
    await renderFold({ hero: <Text>hero</Text> });

    for (const label of [...CONTEXTUAL, "rawatib-card", "continue-card", "madhhab-card"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText(/^More for today/)).toBeNull();
  });

  it("shows only the hero and the base cards when nothing else applies", async () => {
    setMockWindowSize(1200);
    await renderFold({ hero: <Text>hero</Text> });

    expect(screen.getByText("hero")).toBeTruthy();
    for (const label of [...CONTEXTUAL, "rawatib-card", "madhhab-card", "pending-setup-callout"]) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });
});

describe("HomeBelowFold dashboard while setup is deferred", () => {
  it("leads the main column with the finish-setup card instead of the prompts", async () => {
    const { useOnboardingPending } = jest.requireMock("@/lib/onboarding/deferred-onboarding") as {
      useOnboardingPending: jest.Mock;
    };
    useOnboardingPending.mockReturnValue(true);
    jest.mocked(useShowMadhhabPromptCard).mockReturnValue(true);
    locationStore.setState({ location: buildStoredLocation({ source: "default" }) });
    setMockWindowSize(1300);
    try {
      await renderFold({ hero: <Text>hero</Text> });
      expect(screen.getByText("pending-setup-callout")).toBeTruthy();
      expect(screen.queryByText("madhhab-card")).toBeNull();
      expect(screen.queryByText("location-banner")).toBeNull();
    } finally {
      useOnboardingPending.mockReturnValue(false);
    }
  });
});

describe("HomeBelowFold seasonal banner dismiss", () => {
  beforeEach(() => __resetSeasonalBannerStore());

  it("hides the banner for this season and says how to bring it back", async () => {
    jest
      .mocked(useSeasonalBanner)
      .mockReturnValue({ season: {} as never, dismissKey: "ramadan:1448" });
    await renderFold();

    const { onDismiss } = lastProps(SeasonalThemeBanner as never) as { onDismiss: () => void };
    await act(async () => onDismiss());

    expect(seasonalBannerStore.getState().dismissed).toContain("ramadan:1448");
    expect(mockToast.info).toHaveBeenCalledWith(
      en.seasonalTheme.hiddenToast,
      en.seasonalTheme.hiddenToastHint,
    );
  });
});

describe("HomeBelowFold daily goal with nothing to track", () => {
  it("shows an empty goal without a breakdown", async () => {
    await summary({ salahTotal: 0, zikrTotal: 0 });
    await renderFold();

    expect(screen.getByText("0 of 0 tasks")).toBeTruthy();
    expect(screen.queryByText(/^\d+\/\d+$/)).toBeNull();
  });
});

describe("HomeBelowFold Explore edit mode", () => {
  async function enterEditMode() {
    await setPreferences({ quickActionOrder: ["quran", "qibla"] });
    const view = await renderFold();
    await fireEvent(
      screen.getByLabelText(new RegExp(`^${en.actions.quran}(, New)?$`)),
      "longPress",
    );
    expect(screen.getByText(en.home.exploreEditHint)).toBeTruthy();
    return view;
  }

  it("leaves edit mode on Escape and ignores other keys (web)", async () => {
    await enterEditMode();
    expect(await pressWebKey("a")).toBeUndefined();
    expect(screen.getByText(en.home.exploreEditHint)).toBeTruthy();
    expect(await pressWebKey("Escape")).toBe(true);
    expect(screen.queryByText(en.home.exploreEditHint)).toBeNull();
  });

  it("leaves edit mode when the screen loses focus", async () => {
    const view = await enterEditMode();
    mockFocused = false;
    await view.rerender(<HomeBelowFold {...PROPS} />);
    expect(screen.queryByText(en.home.exploreEditHint)).toBeNull();
  });

  describe("on Android", () => {
    usePlatform({ OS: "android" });

    it("uses Back to leave edit mode before leaving the screen", async () => {
      let backPress: (() => boolean | null | undefined) | undefined;
      const remove = jest.fn();
      jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
        backPress = handler;
        return { remove };
      });
      try {
        await enterEditMode();
        let handled: boolean | null | undefined;
        await act(async () => {
          handled = backPress?.();
        });
        expect(handled).toBe(true);
        expect(screen.queryByText(en.home.exploreEditHint)).toBeNull();
        expect(remove).toHaveBeenCalled();
      } finally {
        jest.restoreAllMocks();
      }
    });
  });
});
