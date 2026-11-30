import { fireEvent, screen } from "@testing-library/react-native";

import {
  groupVersesByOrder,
  groupVersesInOrder,
  LEARN_VERSES_DEFAULT_ICON,
  type LearnVerse,
  type LearnVerseGroup,
  LearnVersesScreen,
} from "@/components/learn-guide/learn-verses-screen";
import i18n from "@/i18n";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithProviders } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("expo-audio", () => require("@/test-support/mocks/expo-audio").expoAudioMock);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock(
  "@/hooks/use-quran-ayah-range",
  () => require("@/test-support/mocks/use-quran-ayah-range").quranAyahRangeMock,
);

beforeEach(resetExpoRouterMock);

type ThemedVerse = LearnVerse & { theme: "a" | "b" | "c" };

const verse = (id: string, theme: ThemedVerse["theme"], extra: Partial<ThemedVerse> = {}) =>
  ({
    id,
    theme,
    surah: 2,
    ayahFrom: 255,
    label: `Ref ${id}`,
    excerpt: `Excerpt ${id}`,
    ...extra,
  }) satisfies ThemedVerse;

const describeKey = (key: string) => ({ title: `Group ${key}`, icon: LEARN_VERSES_DEFAULT_ICON });

describe("verse grouping", () => {
  const verses = [verse("1", "b"), verse("2", "a"), verse("3", "b")];

  it("keeps first-appearance order", () => {
    const groups = groupVersesInOrder(verses, (v) => v.theme, describeKey);
    expect(groups.map((g) => [g.key, g.verses.map((v) => v.id)])).toEqual([
      ["b", ["1", "3"]],
      ["a", ["2"]],
    ]);
    expect(groups[0]?.title).toBe("Group b");
  });

  it("follows a fixed order and drops empty groups", () => {
    const groups = groupVersesByOrder(
      verses,
      ["a", "b", "c"] as const,
      (v) => v.theme,
      describeKey,
    );
    expect(groups.map((g) => g.key)).toEqual(["a", "b"]);
  });
});

describe("LearnVersesScreen", () => {
  function setup(groups: LearnVerseGroup<ThemedVerse>[]) {
    return renderWithProviders(
      <LearnVersesScreen
        namespace="jannah"
        introKey="jannah.versesLead"
        introTvKey="jannah.versesLeadTv"
        seoPath="/jannah/verses"
        backHref="/jannah"
        surface="jannah"
        ensureContent={() => Promise.resolve()}
        isContentReady={() => true}
        groupVerses={() => groups}
      />,
    );
  }

  it("renders each group with its rows, context and tafsir notes when present", async () => {
    await setup([
      {
        key: "a",
        title: "Group a",
        icon: LEARN_VERSES_DEFAULT_ICON,
        verses: [
          verse("1", "a", { context: "Revealed at Badr", tafsirSummary: "A short note" }),
          verse("2", "a"),
        ],
      },
    ]);
    expect(screen.getByText(i18n.t("jannah.versesTitle"))).toBeTruthy();
    expect(screen.getByText("Group a")).toBeTruthy();
    expect(screen.getByText(i18n.t("reading.reference", { ref: "Ref 1" }))).toBeTruthy();
    expect(screen.getByText("Revealed at Badr")).toBeTruthy();
    expect(screen.getByText(i18n.t("learnKit.tafsirNote", { text: "A short note" }))).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("opens the Qur'an reader at the verse", async () => {
    await setup([
      {
        key: "a",
        title: "Group a",
        icon: LEARN_VERSES_DEFAULT_ICON,
        verses: [verse("1", "a", { surah: 67, ayahFrom: 2 })],
      },
    ]);
    await fireEvent.press(screen.getByRole("link"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "67", ayah: "2" },
    });
  });
});
