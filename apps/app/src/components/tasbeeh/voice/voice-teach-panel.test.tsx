import { fireEvent, screen } from "@testing-library/react-native";

import { VoiceTeachPanel } from "@/components/tasbeeh/voice/voice-teach-panel";
import type { VoiceTeachState } from "@/hooks/use-voice-tasbeeh";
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

const RECORDING: VoiceTeachState = { status: "recording", accepted: 0, target: 3, issue: null };

type PanelProps = Parameters<typeof VoiceTeachPanel>[0];

async function renderPanel(props: Partial<PanelProps> = {}) {
  const all: PanelProps = {
    teach: RECORDING,
    label: "SubhanAllah",
    level: 0.6,
    speaking: false,
    onDone: jest.fn(),
    onCancel: jest.fn(),
    ...props,
  };
  const view = await renderWithTheme(<VoiceTeachPanel {...all} />);
  return { ...all, view };
}

afterEach(() => {
  mockDark = false;
});

describe("VoiceTeachPanel", () => {
  it("prompts for the named Zikr and waits for the first sample", async () => {
    const { onDone, onCancel } = await renderPanel();
    expect(screen.getByText("Say SubhanAllah now")).toBeTruthy();
    expect(screen.getByText("Pause briefly after each one.")).toBeTruthy();
    expect(screen.getByText("Listening…")).toBeTruthy();
    expect(screen.getByLabelText("Microphone level").props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 60,
    });
    // Done stays disabled until a sample is kept.
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(onDone).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("prompts generically for “Something else”", async () => {
    await renderPanel({ label: null });
    expect(screen.getByText("Say your Zikr now")).toBeTruthy();
  });

  it("shows progress once samples are kept, and Done finishes", async () => {
    const { onDone } = await renderPanel({
      teach: { ...RECORDING, accepted: 2 },
      speaking: true,
    });
    expect(screen.getByText("Got it 2/3")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["too-short", "That was too short. Say the whole Zikr."],
    ["too-long", "That went on too long. Say the Zikr once, then pause."],
    ["different", "That sounded different. Say the same Zikr again."],
  ] as const)("explains a %s sample", async (issue, copy) => {
    await renderPanel({ teach: { ...RECORDING, accepted: 1, issue } });
    expect(screen.getByText(copy)).toBeTruthy();
  });

  it("compact: no pause hint, everything on one line", async () => {
    await renderPanel({ compact: true, teach: { ...RECORDING, accepted: 1 } });
    expect(screen.getByText("Say SubhanAllah now")).toBeTruthy();
    expect(screen.queryByText("Pause briefly after each one.")).toBeNull();
    expect(screen.getByText("Got it 1/3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("uses a stronger border in dark mode", async () => {
    const { view } = await renderPanel();
    const lightBorder = flattenStyle(
      screen.getByTestId("voice-teach-panel").props.style,
    ).borderColor;
    await view.unmount();
    mockDark = true;
    await renderPanel();
    const darkBorder = flattenStyle(
      screen.getByTestId("voice-teach-panel").props.style,
    ).borderColor;
    expect(darkBorder).not.toBe(lightBorder);
  });
});
