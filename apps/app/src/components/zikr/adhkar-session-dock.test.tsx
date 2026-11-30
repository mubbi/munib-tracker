import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import * as Reanimated from "react-native-reanimated";

import type { AdhkarCounterControls } from "@/components/zikr/adhkar-counter-panel";
import type { VoiceSteps } from "@/hooks/use-voice-tasbeeh-steps";
import { triggerHaptic } from "@/lib/haptics";
import { ancestorProps } from "@/test-support/fiber";
import { setMockLiquidGlass } from "@/test-support/mocks/glass-surface";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { AdhkarSessionDock } from "./adhkar-session-dock";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/components/ui/glass-surface", () =>
  require("@/test-support/mocks/glass-surface").glassSurfaceWithComponentMock(),
);
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);

const mockTheme = { dark: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const result = actual.useThemeTokens();
      return mockTheme.dark ? { ...result, tokens: { ...result.tokens, isDark: true } } : result;
    },
  };
});

type DockProps = Parameters<typeof AdhkarSessionDock>[0];

function handsFree(
  overrides: Partial<VoiceSteps> = {},
  listening = false,
  recording = false,
): VoiceSteps {
  return {
    voice: {
      listening,
      teach: { status: recording ? "recording" : "idle" },
    } as unknown as VoiceSteps["voice"],
    offered: true,
    eligible: true,
    on: true,
    needsChoice: false,
    atLimit: false,
    stopNotice: null,
    sheetOpen: false,
    toggle: jest.fn(),
    teach: jest.fn(),
    skipTeaching: jest.fn(),
    closeSheet: jest.fn(),
    ...overrides,
  } as VoiceSteps;
}

function props(overrides: Partial<DockProps> = {}): DockProps {
  const base: AdhkarCounterControls = {
    count: 5,
    target: 33,
    advancing: false,
    onTap: jest.fn(),
    onUndo: jest.fn(),
    onComplete: jest.fn(),
    onReset: jest.fn(),
    onPrev: jest.fn(),
    onNext: jest.fn(),
    canPrev: true,
    canNext: true,
  };
  return { ...base, ...overrides };
}

async function renderDock(overrides: Partial<DockProps> = {}) {
  const p = props(overrides);
  const view = await renderWithTheme(<AdhkarSessionDock {...p} />);
  return { p, view };
}

const pad = () => screen.getByRole("button", { name: "Count" });
const NEXT = "Next: Alhamdulillah · ×33";

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockTheme.dark = false;
  setMockLiquidGlass(false);
  resetMockWindowSize();
});

describe("AdhkarSessionDock", () => {
  it("counts a tap on the pad and shows what remains", async () => {
    const { p } = await renderDock();
    expect(pad().props.accessibilityValue).toMatchObject({ now: 5, max: 33, text: "5 of 33" });
    expect(screen.getByText("Tap to count")).toBeTruthy();
    expect(screen.getByText("28 left")).toBeTruthy();
    await fireEvent.press(pad());
    expect(triggerHaptic).toHaveBeenCalledWith("light");
    expect(p.onTap).toHaveBeenCalledTimes(1);
  });

  it("celebrates the tap that completes the zikr", async () => {
    const { p } = await renderDock({ count: 2, target: 3 });
    await fireEvent.press(pad());
    expect(triggerHaptic).toHaveBeenCalledWith("success");
    expect(p.onTap).toHaveBeenCalled();
  });

  it("ignores taps while advancing", async () => {
    const { p } = await renderDock({ advancing: true });
    await fireEvent.press(pad());
    expect(triggerHaptic).not.toHaveBeenCalled();
    expect(p.onTap).not.toHaveBeenCalled();
  });

  it("only buzzes once the zikr is recited", async () => {
    const { p } = await renderDock({ count: 3, target: 3 });
    expect(screen.getByText("Recited")).toBeTruthy();
    expect(pad().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(pad());
    expect(triggerHaptic).toHaveBeenCalledWith("light");
    expect(p.onTap).not.toHaveBeenCalled();
  });

  it("asks for one tap after reciting an untargeted zikr", async () => {
    await renderDock({ count: 0, target: 1 });
    expect(screen.getByRole("button", { name: "Tap once you have recited it" })).toBeTruthy();
    expect(screen.getByText("Tap after reciting")).toBeTruthy();
    expect(screen.queryByText(/left$/)).toBeNull();
  });

  it("treats a zero target as done", async () => {
    await renderDock({ count: 0, target: 0 });
    const button = screen.getByRole("button", { name: "Tap once you have recited it" });
    expect(button.props.accessibilityValue).toMatchObject({ now: 0, max: 0 });
    expect(screen.getByText("Recited")).toBeTruthy();
  });

  it("fills the pad in proportion to the count once it is measured", async () => {
    const withTiming = jest.spyOn(Reanimated, "withTiming");
    await renderDock({ count: 11, target: 33 });
    await fireEvent(pad(), "layout", { nativeEvent: { layout: { width: 300, height: 84 } } });
    expect(withTiming).toHaveBeenLastCalledWith(100, { duration: 220 });
  });

  it("jumps the fill without animating under reduced motion", async () => {
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const withTiming = jest.spyOn(Reanimated, "withTiming");
    const withSequence = jest.spyOn(Reanimated, "withSequence");
    const { view, p } = await renderDock();
    await view.rerender(<AdhkarSessionDock {...p} count={6} />);
    expect(withTiming).not.toHaveBeenCalled();
    expect(withSequence).not.toHaveBeenCalled();
  });

  it("pops the count when it changes", async () => {
    const withSequence = jest.spyOn(Reanimated, "withSequence");
    const { view, p } = await renderDock();
    expect(withSequence).not.toHaveBeenCalled();
    await view.rerender(<AdhkarSessionDock {...p} count={6} />);
    expect(withSequence).toHaveBeenCalledTimes(1);
  });

  it("reports its height when laid out", async () => {
    const onHeightChange = jest.fn();
    await renderDock({ onHeightChange, nextLabel: NEXT });
    await fireEvent(screen.getByText(NEXT), "layout", {
      nativeEvent: { layout: { width: 390, height: 212 } },
    });
    expect(onHeightChange).toHaveBeenCalledWith(212);
  });

  it("tolerates layout without a height listener", async () => {
    await renderDock({ nextLabel: NEXT });
    await fireEvent(screen.getByText(NEXT), "layout", {
      nativeEvent: { layout: { width: 390, height: 212 } },
    });
    expect(screen.getByText(NEXT)).toBeTruthy();
  });

  it("steps between adhkar and disables the ends", async () => {
    const { p, view } = await renderDock({ canNext: false });
    await fireEvent.press(screen.getByRole("button", { name: "Previous Zikr" }));
    expect(p.onPrev).toHaveBeenCalled();
    await view.rerender(<AdhkarSessionDock {...p} canPrev={false} />);
    expect(
      screen.getByRole("button", { name: "Previous Zikr" }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByRole("button", { name: "Next Zikr" }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it.each([
    [false, "Hands-free on"],
    [true, "Listening"],
  ])("badges hands-free state (listening=%s)", async (listening, label) => {
    await renderDock({ handsFree: handsFree({}, listening) });
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText(/^Next:/)).toBeNull();
  });

  it("shows no badge while hands-free is off", async () => {
    await renderDock({ handsFree: handsFree({ on: false }), voicePanel: <Text>Teach</Text> });
    expect(screen.queryByText("Hands-free on")).toBeNull();
    expect(screen.getByText("Teach")).toBeTruthy();
  });

  it("hides the count pad while a zikr is being taught", async () => {
    await renderDock({ handsFree: handsFree({}, false, true) });
    expect(screen.queryByRole("button", { name: "Count" })).toBeNull();
    expect(screen.getByRole("button", { name: "Count", includeHiddenElements: true })).toBeTruthy();
  });

  it("keeps the count pad visible otherwise", async () => {
    await renderDock({ handsFree: handsFree() });
    expect(pad()).toBeTruthy();
  });

  it("uses a taller pad on tablets", async () => {
    setMockWindowSize(800);
    await renderDock();
    expect(flattenStyle(pad().props.style).height).toBe(100);
  });

  it("uses the phone pad height on a narrow screen", async () => {
    setMockWindowSize(360);
    await renderDock();
    expect(flattenStyle(pad().props.style).height).toBe(84);
  });

  it("tints the pad differently in dark mode", async () => {
    await renderDock();
    const light = flattenStyle(pad().props.style).backgroundColor;
    await screen.unmount();
    mockTheme.dark = true;
    await renderDock();
    expect(flattenStyle(pad().props.style).backgroundColor).not.toBe(light);
  });

  it.each([
    [false, true],
    [true, false],
    [true, true],
  ])("renders under dark=%s / liquid glass=%s", async (dark, glass) => {
    mockTheme.dark = dark;
    setMockLiquidGlass(glass);
    await renderDock();
    expect(pad().props.accessibilityValue).toMatchObject({ now: 5 });
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("focuses the pad and never shows the hands-free badge", async () => {
      await renderDock({ handsFree: handsFree() });
      expect(screen.queryByText("Hands-free on")).toBeNull();
      expect(ancestorProps(pad(), (p) => p.scaleTo === 0.97).hasTVPreferredFocus).toBe(true);
    });
  });
});
