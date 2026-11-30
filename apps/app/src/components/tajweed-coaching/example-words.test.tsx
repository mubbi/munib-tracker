import type { QuranWord, TajweedWordRef } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { getSurahByNumber } from "@/lib/quran-meta";
import { useIsRTL } from "@/lib/rtl";
import { ancestorProps } from "@/test-support/fiber";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { ExampleWords } from "./example-words";
import { useCoachingWords, wordRefKey } from "./use-coaching-words";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("./use-coaching-words", () => ({
  ...jest.requireActual("./use-coaching-words"),
  useCoachingWords: jest.fn(),
}));
jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: jest.fn(() => false),
}));

const W = en.tajweedCoaching.words;
const mockedWords = jest.mocked(useCoachingWords);
const mockedRtl = jest.mocked(useIsRTL);

const IKHLAS: TajweedWordRef = { surah: 112, ayah: 3, wordIndex: 1 };
const UNKNOWN_SURAH: TajweedWordRef = { surah: 999, ayah: 2, wordIndex: 0 };
const MISSING: TajweedWordRef = { surah: 112, ayah: 4, wordIndex: 0 };

function word(arabic: string, audioUrl?: string): QuranWord {
  return { arabic, translit: "", gloss: "", ...(audioUrl && { audioUrl }) } as QuranWord;
}

function serve(entries: [TajweedWordRef, QuranWord][], loading = false) {
  mockedWords.mockReturnValue({
    words: new Map(entries.map(([ref, w]) => [wordRefKey(ref), w])),
    loading,
  });
}

const ikhlasName = () => getSurahByNumber(112)?.nameTransliteration ?? "";

beforeEach(() => {
  resetAudioPlayerMock();
  mockedRtl.mockReturnValue(false);
});

describe("ExampleWords", () => {
  it("renders nothing without refs", async () => {
    serve([]);
    await renderWithTheme(<ExampleWords refs={[]} />);
    expect(screen.toJSON()).toBeNull();
  });

  it("says the words are loading", async () => {
    serve([], true);
    await renderWithTheme(<ExampleWords refs={[IKHLAS]} />);
    expect(screen.getByText(W.loading)).toBeTruthy();
  });

  it("says the words need a connection when none resolved", async () => {
    serve([]);
    await renderWithTheme(<ExampleWords refs={[IKHLAS]} />);
    expect(screen.getByText(W.unavailable)).toBeTruthy();
  });

  it("plays a word that has recitation audio", async () => {
    serve([[IKHLAS, word("لَمْ", "https://audio.test/112/3/1.mp3")]]);
    await renderWithTheme(<ExampleWords refs={[IKHLAS]} />);

    const label = `${ikhlasName()}, ayah 3, word 2`;
    const chip = screen.getByRole("button", { name: label });
    expect(chip.props.accessibilityHint).toBe(W.playHint);
    expect(screen.getByText("112:3")).toBeTruthy();

    await fireEvent.press(chip);
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [
        {
          id: "tajweed-word:112:3:1",
          title: ikhlasName(),
          subtitle: "Ayah 3 · word 2",
          uri: "https://audio.test/112/3/1.mp3",
        },
      ],
      0,
    );
  });

  it("keeps a word without audio inert, labels an unknown surah by number, skips missing words", async () => {
    serve([[UNKNOWN_SURAH, word("كَلِمَة")]]);
    await renderWithTheme(<ExampleWords refs={[UNKNOWN_SURAH, MISSING]} />);

    const chips = screen.getAllByRole("button");
    expect(chips).toHaveLength(1);
    const chip = screen.getByRole("button", { name: "999, ayah 2, word 1" });
    expect(chip.props.accessibilityHint).toBe(W.noAudio);
    expect(chip).toBeDisabled();

    await fireEvent.press(chip);
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
  });

  it("plays nothing even if a chip without audio receives a press anyway", async () => {
    serve([[IKHLAS, word("لَمْ")]]);
    await renderWithTheme(<ExampleWords refs={[IKHLAS]} />);
    // A platform that ignores `disabled` would still call the chip's handler.
    const chip = ancestorProps<{ disabled: boolean; onPress: () => void }>(
      screen.getByRole("button"),
      (props) => typeof props.onPress === "function" && props.disabled === true,
    );
    chip.onPress();
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
  });

  it("lays the chips out in reading order for both directions", async () => {
    serve([[IKHLAS, word("لَمْ")]]);
    const view = await renderWithTheme(<ExampleWords refs={[IKHLAS]} />);
    const direction = () => {
      // Walk up to the wrapping row (the first ancestor with a flexDirection).
      let node = screen.getByRole("button").parent;
      while (node && !flattenStyle(node.props.style).flexWrap) node = node.parent;
      return flattenStyle(node?.props.style).flexDirection;
    };
    expect(direction()).toBe("row-reverse");

    mockedRtl.mockReturnValue(true);
    await view.rerender(<ExampleWords refs={[IKHLAS]} />);
    expect(direction()).toBe("row");
  });
});
