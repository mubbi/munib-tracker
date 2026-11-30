import { fireEvent, screen } from "@testing-library/react-native";
import { SurahNavCard } from "@/components/quran/surah-reader/surah-nav-card";
import { getSurahByNumber } from "@/lib/quran";
import { pressableProps } from "@/test-support/fiber";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/quran/recite-along-button", () => {
  const { Text } = require("react-native");
  return {
    ReciteAlongButton: ({ passage }: { passage: { surah: number; ayahEnd: number } }) => (
      <Text>{`recite-along ${passage.surah}:${passage.ayahEnd}`}</Text>
    ),
  };
});

const mockWholeSurah = jest.fn();
jest.mock("@/lib/recite-along/passages", () => {
  const actual = jest.requireActual("@/lib/recite-along/passages");
  return {
    ...actual,
    wholeSurah: (surah: number) => mockWholeSurah(surah),
  };
});

type Props = Parameters<typeof SurahNavCard>[0];

function nameOf(n: number): string {
  const surah = getSurahByNumber(n);
  if (!surah) throw new Error(`missing surah ${n}`);
  return surah.nameTransliteration;
}

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    surahNumber: 2,
    ayahCount: 286,
    onGoToSurah: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<SurahNavCard {...props} />);
  return props;
}

describe("SurahNavCard", () => {
  beforeEach(() => {
    mockWholeSurah.mockReset();
    mockWholeSurah.mockImplementation(jest.requireActual("@/lib/recite-along/passages").wholeSurah);
  });

  describe("pane", () => {
    it("navigates to the previous and next surahs", async () => {
      const props = await setup();
      const prev = screen.getByLabelText(`Previous: ${nameOf(1)}, surah 1`);
      const next = screen.getByLabelText(`Next: ${nameOf(3)}, surah 3`);
      await fireEvent.press(prev);
      expect(props.onGoToSurah).toHaveBeenCalledWith(1);
      await fireEvent.press(next);
      expect(props.onGoToSurah).toHaveBeenCalledWith(3);
    });

    it("keeps a disabled placeholder for a missing previous surah", async () => {
      const props = await setup({ surahNumber: 1, ayahCount: 7 });
      const prev = screen.getByLabelText("Previous");
      expect(prev.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
      expect(screen.getByText("—")).toBeTruthy();
      pressableProps<{ onPress: () => void }>(prev).onPress();
      expect(props.onGoToSurah).not.toHaveBeenCalled();
    });

    it("keeps a disabled placeholder for a missing next surah", async () => {
      await setup({ surahNumber: 114, ayahCount: 6 });
      expect(screen.getByLabelText("Next").props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: true }),
      );
      expect(screen.getByLabelText(`Previous: ${nameOf(113)}, surah 113`)).toBeTruthy();
    });

    it("hides the jump field and play button when their handlers are absent", async () => {
      await setup();
      expect(screen.queryByLabelText("Go to ayah number")).toBeNull();
      expect(screen.queryByText("Play surah")).toBeNull();
    });

    it("rejects an empty or out-of-range ayah and clears the error on edit", async () => {
      const onJumpToAyah = jest.fn();
      await setup({ ayahCount: 7, surahNumber: 1, onJumpToAyah });

      await fireEvent.press(screen.getByText("Go"));
      expect(screen.getByText("Enter an ayah between 1 and 7")).toBeTruthy();

      await fireEvent.changeText(screen.getByLabelText("Go to ayah number"), "9");
      expect(screen.queryByText("Enter an ayah between 1 and 7")).toBeNull();
      await fireEvent.press(screen.getByText("Go"));
      expect(screen.getByText("Enter an ayah between 1 and 7")).toBeTruthy();

      // Typing again while valid keeps the field error-free.
      await fireEvent.changeText(screen.getByLabelText("Go to ayah number"), "3");
      await fireEvent.changeText(screen.getByLabelText("Go to ayah number"), "4");
      expect(screen.queryByText("Enter an ayah between 1 and 7")).toBeNull();
      expect(onJumpToAyah).not.toHaveBeenCalled();
    });

    it("jumps to a valid ayah from the keyboard and resets the field", async () => {
      const onJumpToAyah = jest.fn();
      await setup({ ayahCount: 7, surahNumber: 1, onJumpToAyah });
      const field = screen.getByLabelText("Go to ayah number");
      await fireEvent.changeText(field, "5");
      await fireEvent(field, "submitEditing");
      expect(onJumpToAyah).toHaveBeenCalledWith(5);
      expect(screen.getByLabelText("Go to ayah number").props.value).toBe("");
    });

    it.each([
      [{ audioActive: false, audioPlaying: false }, "Play surah"],
      [{ audioActive: true, audioPlaying: false }, "Play"],
      [{ audioActive: true, audioPlaying: true }, "Pause"],
    ])("labels the play control for %o as %s", async (audio, label) => {
      const onPlayPause = jest.fn();
      await setup({ ...audio, onPlayPause });
      await fireEvent.press(screen.getByText(label));
      expect(onPlayPause).toHaveBeenCalledTimes(1);
    });

    it("offers recite-along for the whole surah", async () => {
      await setup({ surahNumber: 1, ayahCount: 7 });
      expect(screen.getByText("recite-along 1:7")).toBeTruthy();
    });

    it("omits recite-along when the surah has no passage", async () => {
      mockWholeSurah.mockReturnValue(null);
      await setup({ surahNumber: 1, ayahCount: 7 });
      expect(mockWholeSurah).toHaveBeenCalledWith(1);
      expect(screen.queryByText(/recite-along/)).toBeNull();
    });
  });

  describe("footer", () => {
    it("renders a toolbar with both steps mid-Qur'an", async () => {
      const props = await setup({ variant: "footer" });
      const footer = screen.getByTestId("surah-nav-footer");
      expect(footer.props.accessibilityRole).toBe("toolbar");
      expect(footer.props.accessibilityLabel).toBe("Surah navigation");
      await fireEvent.press(screen.getByLabelText(`Next: ${nameOf(3)}, surah 3`));
      expect(props.onGoToSurah).toHaveBeenCalledWith(3);
      expect(screen.queryByText(/recite-along/)).toBeNull();
    });

    it("drops the missing previous step on Al-Fatihah", async () => {
      await setup({ variant: "footer", surahNumber: 1, ayahCount: 7 });
      expect(screen.queryByLabelText("Previous")).toBeNull();
      expect(screen.getByLabelText(`Next: ${nameOf(2)}, surah 2`)).toBeTruthy();
    });

    it("drops the missing next step on An-Nas", async () => {
      await setup({ variant: "footer", surahNumber: 114, ayahCount: 6 });
      expect(screen.queryByLabelText("Next")).toBeNull();
      expect(screen.getByLabelText(`Previous: ${nameOf(113)}, surah 113`)).toBeTruthy();
    });
  });
});
