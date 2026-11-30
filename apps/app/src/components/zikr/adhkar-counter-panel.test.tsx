import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { triggerHaptic } from "@/lib/haptics";
import { ancestorProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { type AdhkarCounterControls, AdhkarCounterPanel } from "./adhkar-counter-panel";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

function controls(overrides: Partial<AdhkarCounterControls> = {}): AdhkarCounterControls {
  return {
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
    ...overrides,
  };
}

async function renderPanel(overrides: Partial<AdhkarCounterControls> = {}) {
  const props = controls(overrides);
  const view = await renderWithTheme(<AdhkarCounterPanel {...props} />);
  return { props, view };
}

afterEach(() => jest.clearAllMocks());

describe("AdhkarCounterPanel", () => {
  it("counts a tap on the ring with a light haptic", async () => {
    const { props } = await renderPanel();
    const ring = screen.getByRole("button", { name: "Count" });
    expect(ring.props.accessibilityValue).toMatchObject({ now: 5, max: 33, text: "5 of 33" });
    expect(screen.getByText("of 33")).toBeTruthy();
    expect(screen.getByText("Tap the ring or press Space to count")).toBeTruthy();
    await fireEvent.press(ring);
    expect(triggerHaptic).toHaveBeenCalledWith("light");
    expect(props.onTap).toHaveBeenCalledTimes(1);
  });

  it("celebrates the tap that meets the target", async () => {
    const { props } = await renderPanel({ count: 32 });
    await fireEvent.press(screen.getByRole("button", { name: "Count" }));
    expect(triggerHaptic).toHaveBeenCalledWith("success");
    expect(props.onTap).toHaveBeenCalled();
  });

  it("ignores taps while advancing to the next zikr", async () => {
    const { props } = await renderPanel({ advancing: true });
    await fireEvent.press(screen.getByRole("button", { name: "Count" }));
    expect(triggerHaptic).toHaveBeenCalledWith("light");
    expect(props.onTap).not.toHaveBeenCalled();
  });

  it("shows Recited and stops counting once the target is met", async () => {
    const { props } = await renderPanel({ count: 40, target: 3 });
    const ring = screen.getByRole("button", { name: "Count" });
    expect(ring.props.accessibilityState).toMatchObject({ disabled: true });
    expect(ring.props.accessibilityValue).toMatchObject({ now: 3, text: "3 of 3" });
    expect(screen.getByText("Recited")).toBeTruthy();
    await fireEvent.press(ring);
    expect(props.onTap).not.toHaveBeenCalled();
  });

  it("asks for a single tap once recited for an untargeted zikr", async () => {
    await renderPanel({ count: 0, target: 1 });
    expect(screen.getAllByText("Tap once you have recited it").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Tap once you have recited it" })).toBeTruthy();
    expect(screen.getByText("Once")).toBeTruthy();
  });

  it("treats a zero target as already done with an empty ring", async () => {
    await renderPanel({ count: 0, target: 0 });
    const ring = screen.getByRole("button", { name: "Tap once you have recited it" });
    expect(ring.props.accessibilityState).toMatchObject({ disabled: true });
    expect(ring.props.accessibilityValue).toMatchObject({ now: 0, max: 0, text: "0 of 0" });
    expect(screen.getByText("Recited")).toBeTruthy();
    expect(screen.queryByText("Once")).toBeNull();
  });

  it("navigates between adhkar and respects the edges", async () => {
    const { props } = await renderPanel({ canPrev: false });
    await fireEvent.press(screen.getByRole("button", { name: "Next Zikr" }));
    expect(props.onNext).toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Previous Zikr" }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it("previews the next zikr and renders the voice panel", async () => {
    await renderPanel({ nextLabel: "Next: Alhamdulillah · ×33", voicePanel: <Text>Voice</Text> });
    expect(screen.getByText("Next: Alhamdulillah · ×33")).toBeTruthy();
    expect(screen.getByText("Voice")).toBeTruthy();
  });

  it("re-renders the new count after a tap", async () => {
    const { view, props } = await renderPanel({ count: 5 });
    await view.rerender(<AdhkarCounterPanel {...props} count={6} />);
    expect(screen.getByRole("button", { name: "Count" }).props.accessibilityValue).toMatchObject({
      now: 6,
    });
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("takes focus and hints the Select button", async () => {
      await renderPanel();
      expect(screen.getByText("Press Select to count")).toBeTruthy();
      const ring = screen.getByRole("button", { name: "Count" });
      expect(ancestorProps(ring, (p) => p.scaleTo === 0.96).hasTVPreferredFocus).toBe(true);
    });

    it("hints Select for a single recitation", async () => {
      await renderPanel({ count: 0, target: 1 });
      expect(screen.getByText("Press Select once you have recited it")).toBeTruthy();
    });
  });
});
