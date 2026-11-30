import { act, fireEvent, screen } from "@testing-library/react-native";

import { VoiceListeningPanel } from "@/components/tasbeeh/voice/voice-listening-panel";
import type { VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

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

let mockReduceMotion = false;
const mockWithRepeat = jest.fn((animation: unknown) => animation);
const mockCancelAnimation = jest.fn();
const mockWithTiming = jest.fn((toValue: unknown, _config?: { duration: number }) => toValue);
const mockWithSequence = jest.fn((...animations: unknown[]) => animations[animations.length - 1]);
jest.mock("react-native-reanimated", () => ({
  ...require("@/test-support/mocks/reanimated").reanimatedWorkletMock,
  useReducedMotion: () => mockReduceMotion,
  withRepeat: (animation: unknown) => mockWithRepeat(animation),
  cancelAnimation: () => mockCancelAnimation(),
  withTiming: (toValue: unknown, config?: { duration: number }) => mockWithTiming(toValue, config),
  withSequence: (...animations: unknown[]) => mockWithSequence(...animations),
}));

const SUBHANALLAH: VoiceZikr = {
  key: "zikr:after_prayer-tasbih",
  label: "SubhanAllah",
  entry: { arabic: "سُبْحَانَ اللَّهِ", translation: "Glory be to Allah" },
  phrase: "subhanallah",
};

type PanelProps = Parameters<typeof VoiceListeningPanel>[0];

async function renderPanel(props: Partial<PanelProps> = {}) {
  const all: PanelProps = {
    zikr: SUBHANALLAH,
    countingMode: "template",
    listening: true,
    preparing: false,
    level: 0.42,
    stuck: false,
    flashKey: 0,
    stopReason: null,
    showFocusTip: false,
    ...props,
  };
  const view = await renderWithTheme(<VoiceListeningPanel {...all} />);
  return { ...all, view };
}

beforeEach(() => {
  mockDark = false;
  mockReduceMotion = false;
  mockWithRepeat.mockClear();
  mockCancelAnimation.mockClear();
  mockWithTiming.mockClear();
  mockWithSequence.mockClear();
});

describe("VoiceListeningPanel", () => {
  it("renders nothing when idle without a stop reason", async () => {
    await renderPanel({ listening: false, preparing: false });
    expect(screen.queryByText("Listening")).toBeNull();
    expect(screen.queryByTestId("voice-mic-badge", { includeHiddenElements: true })).toBeNull();
  });

  it("renders nothing for a stop reason without a notice (user stop)", async () => {
    await renderPanel({ listening: false, stopReason: "user" });
    expect(screen.queryByText("Listening")).toBeNull();
  });

  it.each([
    ["silence", "Listening paused after a quiet spell. Tap Hands-free to continue."],
    ["background", "Listening stopped when you left the app."],
    ["interrupted", "Listening stopped because the microphone was needed elsewhere."],
    ["target", "Target reached. The microphone is off."],
    ["error", "Hands-free counting stopped. You can keep tapping."],
  ] as const)("explains a %s stop", async (stopReason, copy) => {
    await renderPanel({ listening: false, stopReason });
    expect(screen.getByText(copy)).toBeTruthy();
    expect(screen.queryByText("Listening")).toBeNull();
  });

  it("shows the Zikr, its Arabic and translation, the meter and the taught label", async () => {
    await renderPanel();
    expect(screen.getByText("Listening")).toBeTruthy();
    expect(screen.getByText("Listening for SubhanAllah")).toBeTruthy();
    expect(screen.getByText("سُبْحَانَ اللَّهِ")).toBeTruthy();
    expect(screen.getByText("Glory be to Allah")).toBeTruthy();
    expect(screen.getByLabelText("Microphone level").props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 42,
    });
    expect(
      screen.getByText("Counts only the Zikr you taught — tap to correct any miscount."),
    ).toBeTruthy();
    // The slow breathing pulse runs while listening.
    expect(mockWithRepeat).toHaveBeenCalled();
  });

  it("labels pause counting as less accurate and shows the stuck hint and focus tip", async () => {
    await renderPanel({ countingMode: "pause", stuck: true, showFocusTip: true });
    expect(
      screen.getByText("Counts each pause — less accurate. Tap to correct any miscount."),
    ).toBeTruthy();
    expect(screen.getByText("Say the phrase clearly, or tap to count")).toBeTruthy();
    expect(
      screen.getByText("Tip: the Focus / Night design keeps the screen calm while you listen."),
    ).toBeTruthy();
  });

  it("shows no counting label for the model spotter", async () => {
    await renderPanel({ countingMode: "spotter" });
    expect(screen.queryByText(/Counts only the Zikr you taught/)).toBeNull();
    expect(screen.queryByText(/Counts each pause/)).toBeNull();
  });

  it("says it is getting ready while preparing, without pulsing", async () => {
    await renderPanel({ listening: false, preparing: true });
    expect(screen.getByText("Getting ready…")).toBeTruthy();
    expect(mockWithRepeat).not.toHaveBeenCalled();
    expect(mockCancelAnimation).toHaveBeenCalled();
  });

  it("keeps the badge still with reduced motion", async () => {
    mockReduceMotion = true;
    await renderPanel();
    expect(mockWithRepeat).not.toHaveBeenCalled();
    expect(mockCancelAnimation).toHaveBeenCalled();
  });

  it("compact: only status, meter and counting label (no Arabic, title or tip)", async () => {
    await renderPanel({ compact: true, showFocusTip: true });
    expect(screen.getByText("Listening")).toBeTruthy();
    expect(screen.queryByText("Listening for SubhanAllah")).toBeNull();
    expect(screen.queryByText("سُبْحَانَ اللَّهِ")).toBeNull();
    expect(screen.queryByText("Glory be to Allah")).toBeNull();
    expect(screen.queryByText(/Tip: the Focus/)).toBeNull();
    expect(screen.getByText(/Counts only the Zikr you taught/)).toBeTruthy();
  });

  it("shows no title or Arabic for an unnamed “Something else”", async () => {
    await renderPanel({ zikr: { key: null, label: null, entry: null, phrase: null } });
    expect(screen.getByText("Listening")).toBeTruthy();
    expect(screen.queryByText(/Listening for/)).toBeNull();
  });

  it("shows Arabic without a translation line when there is none", async () => {
    await renderPanel({
      zikr: { ...SUBHANALLAH, entry: { arabic: "الْحَمْدُ لِلَّهِ", translation: "" } },
    });
    expect(screen.getByText("الْحَمْدُ لِلَّهِ")).toBeTruthy();
    expect(screen.queryByText("Glory be to Allah")).toBeNull();
  });

  it("offers re-teaching with a dismiss after repeated corrections", async () => {
    const onReteach = jest.fn();
    const onDismissReteach = jest.fn();
    await renderPanel({ suggestReteach: true, onReteach, onDismissReteach });
    expect(
      screen.getByText("A few counts needed correcting. Re-teach for better accuracy?"),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(onDismissReteach).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Re-teach" }));
    expect(onReteach).toHaveBeenCalledTimes(1);
  });

  it("offers re-teaching without a dismiss button when none is given", async () => {
    await renderPanel({ suggestReteach: true, onReteach: jest.fn() });
    expect(screen.getByRole("button", { name: "Re-teach" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("does not nudge without a re-teach handler", async () => {
    await renderPanel({ suggestReteach: true });
    expect(screen.queryByText(/Re-teach for better accuracy/)).toBeNull();
  });

  it("flashes and pops the badge on each voice count", async () => {
    const props = await renderPanel();
    expect(mockWithTiming).not.toHaveBeenCalledWith(0, { duration: 650 });
    await act(async () => props.view.rerender(<VoiceListeningPanel {...props} flashKey={1} />));
    expect(mockWithTiming).toHaveBeenCalledWith(0, { duration: 650 });
    expect(mockWithTiming).toHaveBeenCalledWith(1.3, { duration: 90 });
  });

  it("flashes instantly and skips the pop with reduced motion", async () => {
    mockReduceMotion = true;
    const props = await renderPanel();
    await act(async () => props.view.rerender(<VoiceListeningPanel {...props} flashKey={2} />));
    expect(mockWithTiming).toHaveBeenCalledWith(0, { duration: 0 });
    expect(mockWithTiming).not.toHaveBeenCalledWith(1.3, { duration: 90 });
  });

  it("uses a stronger border in dark mode", async () => {
    const panelBorder = () =>
      flattenStyle(
        parentOf(screen.getByTestId("voice-mic-badge", { includeHiddenElements: true }), 2).props
          .style,
      ).borderColor;
    const { view } = await renderPanel();
    const light = panelBorder();
    await view.unmount();
    mockDark = true;
    await renderPanel();
    expect(panelBorder()).toEqual(expect.any(String));
    expect(panelBorder()).not.toBe(light);
  });
});
