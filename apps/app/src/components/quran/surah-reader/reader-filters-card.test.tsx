import { fireEvent, screen } from "@testing-library/react-native";
import { ReaderFiltersCard } from "@/components/quran/surah-reader/reader-filters-card";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/quran/recite-along-button", () => {
  const { Text } = require("react-native");
  return {
    ReciteAlongButton: ({ passage }: { passage: { surah: number; ayahEnd: number } }) => (
      <Text>{`recite-along ${passage.surah}:${passage.ayahEnd}`}</Text>
    ),
  };
});
const mockUpdateQuranPrefs = jest.fn();
jest.mock("@/lib/settings/quran-shortcuts", () => ({
  ...jest.requireActual("@/lib/settings/quran-shortcuts"),
  updateQuranPrefs: (patch: unknown) => mockUpdateQuranPrefs(patch),
}));

type Props = Parameters<typeof ReaderFiltersCard>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    reciterName: "Mishary Alafasy",
    translationName: "Sahih International",
    secondTranslationName: "None",
    tafsirName: "Ibn Kathir",
    translationLoading: false,
    usingFallback: false,
    showTransliteration: false,
    showTranslation: true,
    showWordByWord: false,
    showTajweed: false,
    studyExtrasLoading: false,
    playbackLabel: "Repeat off",
    playbackActive: false,
    onToggleTransliteration: jest.fn(),
    onToggleTranslation: jest.fn(),
    onOpenLayout: jest.fn(),
    onOpenReciter: jest.fn(),
    onOpenEdition: jest.fn(),
    onOpenPlayback: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<ReaderFiltersCard {...props} />);
  return props;
}

const OFFLINE = "Connect to download this translation. Showing a bundled translation instead.";

describe("ReaderFiltersCard", () => {
  const onPlatform = usePlatformSwitch();
  beforeEach(() => mockUpdateQuranPrefs.mockClear());

  it("opens the layout, reciter and playback pickers", async () => {
    const props = await setup({ playbackActive: true });
    await fireEvent.press(screen.getByRole("button", { name: "Reader layout" }));
    expect(props.onOpenLayout).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Reciter" }));
    expect(props.onOpenReciter).toHaveBeenCalledTimes(1);
    const playback = screen.getByRole("button", { name: "Playback settings" });
    expect(playback.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    await fireEvent.press(playback);
    expect(props.onOpenPlayback).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Mishary Alafasy")).toBeTruthy();
    expect(screen.getByText("Repeat off")).toBeTruthy();
  });

  it.each([
    ["Translation", "translation"],
    ["Second translation", "secondary"],
    ["Tafsir", "tafsir"],
  ])("opens the %s edition sheet", async (name, sheet) => {
    const props = await setup();
    await fireEvent.press(screen.getByRole("button", { name }));
    expect(props.onOpenEdition).toHaveBeenCalledWith(sheet);
  });

  it("shows a skeleton while the translation loads", async () => {
    await setup({ translationLoading: true, usingFallback: true });
    expect(screen.getByLabelText("Loading translation…")).toBeTruthy();
    expect(screen.queryByText(OFFLINE)).toBeNull();
  });

  it("offers a retry when showing the bundled fallback", async () => {
    const onRetryTranslation = jest.fn();
    await setup({ usingFallback: true, onRetryTranslation });
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(onRetryTranslation).toHaveBeenCalledTimes(1);
  });

  it("shows a plain note for the fallback without a retry handler", async () => {
    await setup({ usingFallback: true });
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("forwards the transliteration / translation toggles and writes study layers", async () => {
    const props = await setup({ showWordByWord: true, showTajweed: false });
    await fireEvent(screen.getByLabelText("Show transliteration"), "valueChange", true);
    expect(props.onToggleTransliteration).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByLabelText("Show translation"), "valueChange", false);
    expect(props.onToggleTranslation).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByLabelText("Word by word"), "valueChange", false);
    expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ showWordByWord: false });
    await fireEvent(screen.getByLabelText("Tajweed colors"), "valueChange", true);
    expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ showTajweed: true });
  });

  it.each([
    [{ showWordByWord: true, showTajweed: true }, "Loading words… / Loading tajweed…"],
    [{ showWordByWord: false, showTajweed: true }, "Loading tajweed…"],
    [{ showWordByWord: true, showTajweed: false }, "Loading words…"],
  ])("labels the study-extras skeleton for %o", async (layers, label) => {
    await setup({ ...layers, studyExtrasLoading: true });
    expect(screen.getByLabelText(label)).toBeTruthy();
  });

  it("hides play and recite-along by default", async () => {
    await setup();
    expect(screen.queryByRole("button", { name: "Play surah" })).toBeNull();
    expect(screen.queryByText(/recite-along/)).toBeNull();
  });

  it("offers play surah and recite-along when wired", async () => {
    const onPlaySurah = jest.fn();
    await setup({ onPlaySurah, reciteSurah: 1 });
    await fireEvent.press(screen.getByRole("button", { name: "Play surah" }));
    expect(onPlaySurah).toHaveBeenCalledTimes(1);
    expect(screen.getByText("recite-along 1:7")).toBeTruthy();
  });

  it("hides recite-along for a surah with no passage", async () => {
    await setup({ reciteSurah: 0 });
    expect(screen.queryByText(/recite-along/)).toBeNull();
  });

  it("renders the TV toggles as focusable switches", async () => {
    onPlatform({ isTV: true });
    const props = await setup({ showTransliteration: true });
    const toggle = screen.getByRole("switch", { name: "Show transliteration" });
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    await fireEvent.press(toggle);
    expect(props.onToggleTransliteration).toHaveBeenCalledTimes(1);
  });
});
