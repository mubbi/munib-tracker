import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { isPracticeAvailable } from "@/lib/quran-companion/availability";
import { rebuildCoachingPlan } from "@/lib/tajweed-coaching/actions";
import { tajweedCoachingStore } from "@/stores/tajweed-coaching-store";
import { resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

import { COACHING_TAB_HREF, CoachingPlanCard } from "./coaching-plan-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("@/lib/quran-companion/availability", () => ({
  isPracticeAvailable: jest.fn(() => true),
}));
jest.mock("@/lib/tajweed-coaching/actions", () => ({
  rebuildCoachingPlan: jest.fn(async () => "ok"),
}));
jest.mock("@/api/quran-words", () => ({ fetchSurahWords: jest.fn(async () => ({})) }));

const rebuild = jest.mocked(rebuildCoachingPlan);
const available = jest.mocked(isPracticeAvailable);

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function seedPlan(heads: string[]) {
  await tajweedCoachingStore.getState().setPlan({
    createdAt: "2026-11-24T00:00:00.000Z",
    items: heads.map((head) => ({ head: head as never, words: [] })),
  });
}

beforeEach(async () => {
  resetExpoRouterMock();
  resetAudioPlayerMock();
  rebuild.mockReset();
  rebuild.mockResolvedValue("ok");
  available.mockReturnValue(true);
  await AsyncStorage.clear();
  await tajweedCoachingStore.getState().load();
  await tajweedCoachingStore.getState().setPlan(null);
});

describe("CoachingPlanCard", () => {
  it("stays hidden while there is no plan, but rebuilds it once for the session", async () => {
    await renderWithTheme(<CoachingPlanCard sessionId="s1" />);
    await settle();
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith("en");
    expect(screen.queryByText("Practice these sounds")).toBeNull();
  });

  it("shows the first two plan items and links to the full plan", async () => {
    await seedPlan(["qalqalah", "ghunna", "gemination"]);
    await renderWithTheme(<CoachingPlanCard sessionId="s1" />);
    await settle();

    expect(screen.getByText("Practice these sounds")).toBeTruthy();
    expect(screen.getByText("From the ayahs you just practiced.")).toBeTruthy();
    expect(screen.getByText("Qalqalah (echo)")).toBeTruthy();
    expect(screen.getByText("Ghunnah (nasal sound)")).toBeTruthy();
    expect(screen.queryByText("Shaddah (doubled letter)")).toBeNull();
    // Compact cards: no rule explanation.
    expect(screen.queryByText(/^About /)).toBeNull();

    await fireEvent.press(screen.getByText("See your coaching plan"));
    expect(mockRouter.push).toHaveBeenCalledWith(COACHING_TAB_HREF);
  });

  it("rebuilds again only for a new session", async () => {
    const view = await renderWithTheme(<CoachingPlanCard sessionId="s1" />);
    await settle();
    await view.rerender(<CoachingPlanCard sessionId="s1" />);
    await settle();
    expect(rebuild).toHaveBeenCalledTimes(1);

    await view.rerender(<CoachingPlanCard sessionId="s2" />);
    await settle();
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  it("keeps the stored plan when the rebuild fails offline", async () => {
    rebuild.mockRejectedValue(new Error("offline"));
    await seedPlan(["qalqalah"]);
    await renderWithTheme(<CoachingPlanCard sessionId="s1" />);
    await settle();
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Qalqalah (echo)")).toBeTruthy();
  });

  it("doesn't rebuild where practice isn't available (TV)", async () => {
    available.mockReturnValue(false);
    await seedPlan(["ghunna"]);
    await renderWithTheme(<CoachingPlanCard sessionId="s1" />);
    await settle();
    expect(rebuild).not.toHaveBeenCalled();
    expect(screen.getByText("Ghunnah (nasal sound)")).toBeTruthy();
  });
});
