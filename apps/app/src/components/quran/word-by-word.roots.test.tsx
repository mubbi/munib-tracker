import type { QuranWord } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import type { SurahWordRoots } from "@/components/quran/roots/use-word-roots";
import { QuranWordStudyProviders, WordByWord } from "@/components/quran/word-by-word";
import { withAlpha } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { rootToArabic } from "@/lib/quran-roots";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("expo-audio", () => ({
  useAudioPlayer: () => ({
    pause: jest.fn(),
    play: jest.fn(),
    seekTo: jest.fn(),
    replace: jest.fn(),
  }),
}));

let mockSurahRoots: SurahWordRoots | null = null;
let mockNeedsDownload = false;
jest.mock("@/components/quran/roots/use-word-roots", () => ({
  useSurahWordRoots: () => mockSurahRoots,
  useRootDataNeedsDownload: () => mockNeedsDownload,
}));

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const real = actual.useThemeTokens();
      return mockDark ? { ...real, tokens: { ...real.tokens, isDark: true } } : real;
    },
  };
});

const WORDS: QuranWord[] = [
  { arabic: "بِسْمِ", translit: "bismi", gloss: "In the name" },
  { arabic: "اللَّهِ", translit: "allahi", gloss: "of Allah" },
];

async function renderWords(
  providers: { surah?: number | null; focusWord?: { ayah: number; index: number } | null } = {},
) {
  await renderWithTheme(
    <QuranWordStudyProviders
      wordAudioEnabled={false}
      playingAyah={null}
      activeWordIndex={null}
      wordsByAyah={{ "1": WORDS }}
      surah={providers.surah === undefined ? 1 : providers.surah}
      focusWord={providers.focusWord ?? null}
    >
      <WordByWord ayahNumber={1} arabicSize={24} translitSize={14} glossSize={14} />
    </QuranWordStudyProviders>,
  );
}

const wordTile = (index: number) => {
  const word = WORDS[index];
  if (!word) throw new Error(`no word ${index}`);
  return screen.getByLabelText(`${word.arabic}. ${word.translit}. ${word.gloss}`);
};

const ROOT_CHIP = `Root: ${rootToArabic("smw")}`;

describe("WordByWord roots and focus", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    resetExpoRouterMock();
    mockSurahRoots = null;
    mockNeedsDownload = false;
    mockDark = false;
  });

  it("shows a root chip per aligned word, opens the root, and marks rootless words", async () => {
    mockSurahRoots = {
      roots: new Map([["1:0", ["smw"]]]),
      bundledCounts: new Map([[1, WORDS.length]]),
    };
    await renderWords();
    await fireEvent.press(screen.getByRole("link", { name: ROOT_CHIP }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/roots/[root]",
      params: { root: "smw" },
    });
    expect(screen.getByText("No root")).toBeTruthy();
  });

  it("hides the chips when the dataset's word split doesn't match", async () => {
    mockSurahRoots = {
      roots: new Map([["1:0", ["smw"]]]),
      bundledCounts: new Map([[1, WORDS.length + 1]]),
    };
    await renderWords();
    expect(screen.queryByText(ROOT_CHIP)).toBeNull();
    expect(screen.queryByText("No root")).toBeNull();
  });

  it("offers the root download link while the data is missing", async () => {
    mockNeedsDownload = true;
    await renderWords();
    await fireEvent.press(screen.getByRole("link", { name: "Show word roots" }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/search",
      params: { mode: "root" },
    });
  });

  it("skips the download link outside a surah reader", async () => {
    mockNeedsDownload = true;
    await renderWords({ surah: null });
    expect(screen.queryByText("Show word roots")).toBeNull();
  });

  it("skips the download link and chips on TV", async () => {
    onPlatform({ isTV: true });
    mockNeedsDownload = true;
    mockSurahRoots = {
      roots: new Map([["1:0", ["smw"]]]),
      bundledCounts: new Map([[1, WORDS.length]]),
    };
    await renderWords();
    expect(screen.queryByText("Show word roots")).toBeNull();
    expect(screen.queryByText(ROOT_CHIP)).toBeNull();
  });

  it("highlights the deep-linked word with the dark-theme tint", async () => {
    mockDark = true;
    const { result } = await renderHookWithTheme(() => useThemeTokens());
    await renderWords({ focusWord: { ayah: 1, index: 1 } });
    const focused = flattenStyle(wordTile(1).props.style);
    expect(focused.backgroundColor).toBe(withAlpha(result.current.colors.accent, 0.22));
    expect(focused.borderColor).toBe(result.current.colors.accent);
    expect(flattenStyle(wordTile(0).props.style).borderColor).toBe("transparent");
  });

  it("ignores a focus on a different ayah", async () => {
    await renderWords({ focusWord: { ayah: 2, index: 0 } });
    expect(flattenStyle(wordTile(0).props.style).borderColor).toBe("transparent");
    expect(flattenStyle(wordTile(1).props.style).borderColor).toBe("transparent");
  });
});
