import { fireEvent, screen } from "@testing-library/react-native";

import { KidsMicButton } from "@/components/kids/kids-mic-button";
import type { MicState } from "@/hooks/use-practice-session";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";

async function renderButton(
  props: Partial<{ mic: MicState; preparing: boolean; disabled: boolean }> = {},
) {
  const onPress = jest.fn();
  await renderWithTheme(
    <KidsMicButton mic="idle" preparing={false} disabled={false} onPress={onPress} {...props} />,
  );
  return { onPress };
}

describe("KidsMicButton", () => {
  it("offers Start with a hint while idle and fires onPress", async () => {
    const { onPress } = await renderButton();
    const button = await screen.findByRole("button", { name: "Start" });
    expect(button.props.accessibilityHint).toBe("Listens while you recite this ayah");
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: false });
    expect(queryHostsByType("ActivityIndicator")).toHaveLength(0);
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each<MicState>(["listening", "starting"])("offers Stop while the mic is %s", async (mic) => {
    await renderButton({ mic });
    const button = await screen.findByRole("button", { name: "Stop" });
    expect(button.props.accessibilityHint).toBeUndefined();
    expect(button.props.accessibilityState.busy).toBe(mic === "starting");
    // Recording shows the stop glyph, never the spinner.
    expect(queryHostsByType("ActivityIndicator")).toHaveLength(0);
  });

  it("shows a spinner and is disabled while the listener prepares", async () => {
    const { onPress } = await renderButton({ preparing: true });
    const button = await screen.findByRole("button", { name: "Getting ready…" });
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(queryHostsByType("ActivityIndicator")).toHaveLength(1);
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("shows a spinner while the mic settles", async () => {
    await renderButton({ mic: "settling" });
    const button = await screen.findByRole("button", { name: "Start" });
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: true });
    expect(queryHostsByType("ActivityIndicator")).toHaveLength(1);
  });

  it("is disabled when the parent disables it", async () => {
    const { onPress } = await renderButton({ disabled: true });
    const button = await screen.findByRole("button", { name: "Start" });
    expect(button.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
