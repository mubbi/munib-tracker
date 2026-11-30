import { act, fireEvent, screen } from "@testing-library/react-native";

import { TvStepButtons, useTvInputFocus } from "@/components/money/tv-number-input";
import { TvLayout } from "@/constants/tv-layout";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

describe("useTvInputFocus", () => {
  const onPlatform = usePlatformSwitch();

  it("adds nothing off TV", async () => {
    const { result } = await renderHookWithTheme(() => useTvInputFocus());
    expect(result.current).toEqual({ focusProps: {}, containerStyle: null });
  });

  it("draws a constant-width ring on TV that turns accent while focused", async () => {
    onPlatform({ isTV: true });
    const { result } = await renderHookWithTheme(() => useTvInputFocus());
    const idle = result.current.containerStyle;
    expect(idle).toEqual(
      expect.objectContaining({
        minHeight: TvLayout.minFocusTarget,
        borderWidth: TvLayout.focusRingWidth,
      }),
    );
    await act(() => result.current.focusProps.onFocus?.());
    const focused = result.current.containerStyle;
    expect(focused?.borderWidth).toBe(idle?.borderWidth);
    expect(focused?.borderColor).not.toBe(idle?.borderColor);
    await act(() => result.current.focusProps.onBlur?.());
    expect(result.current.containerStyle?.borderColor).toBe(idle?.borderColor);
  });
});

describe("TvStepButtons", () => {
  const onPlatform = usePlatformSwitch();

  async function setup(props: Partial<Parameters<typeof TvStepButtons>[0]> = {}) {
    const onChange = jest.fn();
    await renderWithTheme(<TvStepButtons value="3" onChange={onChange} label="Days" {...props} />);
    return { onChange };
  }

  it("renders nothing off TV", async () => {
    await setup();
    expect(screen.queryByLabelText("Increase Days")).toBeNull();
  });

  it("steps the count up and down with the remote", async () => {
    onPlatform({ isTV: true });
    const { onChange } = await setup({ step: 2 });
    await fireEvent.press(screen.getByLabelText("Increase Days"));
    await fireEvent.press(screen.getByLabelText("Decrease Days"));
    expect(onChange.mock.calls).toEqual([["5"], ["1"]]);
  });

  it("never goes below the minimum and disables decrease at it", async () => {
    onPlatform({ isTV: true });
    const { onChange } = await setup({ value: "1", min: 1, step: 5 });
    expect(screen.getByLabelText("Decrease Days").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
    await fireEvent.press(screen.getByLabelText("Increase Days"));
    expect(onChange).toHaveBeenCalledWith("6");
  });

  it("clamps a step past the minimum and keeps fractions in the field's format", async () => {
    onPlatform({ isTV: true });
    const { onChange } = await setup({
      value: "2,5",
      step: 3,
      maxFractionDigits: 1,
      numberFormat: "dot_comma",
    });
    await fireEvent.press(screen.getByLabelText("Decrease Days"));
    await fireEvent.press(screen.getByLabelText("Increase Days"));
    // Clamped to the minimum 0, which the input format shows as an empty field.
    expect(onChange.mock.calls).toEqual([[""], ["5,5"]]);
  });
});
