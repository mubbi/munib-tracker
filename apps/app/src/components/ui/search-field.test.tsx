import { fireEvent, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { Text, type TextInputInstance } from "react-native";

import { SearchField } from "@/components/ui/search-field";
import { Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useIsRTL } from "@/lib/rtl";
import { usePlatform } from "@/test-support/platform";
import { parentOf } from "@/test-support/queries";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: jest.fn(() => false),
}));

beforeEach(() => {
  jest.mocked(useIsRTL).mockReturnValue(false);
});

const input = () => screen.getByLabelText("Search");
const inputStyle = () => flattenStyle(input().props.style);
const fieldStyle = () => flattenStyle(parentOf(input()).props.style);

async function themeTokens() {
  const { result } = await renderHookWithTheme(() => useThemeTokens());
  return result.current;
}

describe("SearchField", () => {
  it("emits text, clears, submits and forwards the ref", async () => {
    const onChangeText = jest.fn();
    const onSubmit = jest.fn();
    const ref = createRef<TextInputInstance>();
    await renderWithTheme(
      <SearchField
        ref={ref}
        value="fajr"
        onChangeText={onChangeText}
        onSubmit={onSubmit}
        placeholder="Search"
        trailing={<Text>T</Text>}
      />,
    );

    await fireEvent.changeText(screen.getByLabelText("Search"), "x");
    expect(onChangeText).toHaveBeenCalledWith("x");
    await fireEvent(screen.getByLabelText("Search"), "submitEditing", {
      nativeEvent: { text: "fajr" },
    });
    expect(onSubmit).toHaveBeenCalledWith("fajr");
    await fireEvent.press(screen.getByLabelText(/clear/i));
    expect(onChangeText).toHaveBeenLastCalledWith("");
    expect(ref.current).toBeTruthy();
    expect(screen.getByText("T")).toBeTruthy();
  });

  it("hides clear when empty and applies autofocus", async () => {
    await renderWithTheme(
      <SearchField
        value=""
        onChangeText={() => {}}
        placeholder="Search"
        direction="rtl"
        autoFocus
      />,
    );

    expect(screen.queryByLabelText(/clear/i)).toBeNull();
    expect(screen.getByLabelText("Search").props.autoFocus).toBe(true);
    expect(inputStyle()).toEqual(
      expect.objectContaining({ writingDirection: "rtl", textAlign: "right" }),
    );
  });

  it("uses an explicit accessibility label over the placeholder", async () => {
    await renderWithTheme(
      <SearchField
        value=""
        onChangeText={() => {}}
        placeholder="Type…"
        accessibilityLabel="Search"
      />,
    );
    expect(input().props.placeholder).toBe("Type…");
    expect(input().props.onSubmitEditing).toBeUndefined();
  });

  it("follows the app direction when none is given", async () => {
    await renderWithTheme(<SearchField value="" onChangeText={() => {}} placeholder="Search" />);
    expect(inputStyle()).toEqual(
      expect.objectContaining({ writingDirection: "ltr", textAlign: "left" }),
    );
  });

  it("aligns to the right in an RTL layout", async () => {
    jest.mocked(useIsRTL).mockReturnValue(true);
    await renderWithTheme(<SearchField value="" onChangeText={() => {}} placeholder="Search" />);
    expect(inputStyle()).toEqual(
      expect.objectContaining({ writingDirection: "rtl", textAlign: "right" }),
    );
  });

  it("does not suppress the web outline on native", async () => {
    await renderWithTheme(<SearchField value="" onChangeText={() => {}} placeholder="Search" />);
    expect(inputStyle().outlineStyle).toBeUndefined();
  });

  it("swaps to the focused surface and forwards focus / blur", async () => {
    const tokens = await themeTokens();
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    await renderWithTheme(
      <SearchField
        value=""
        onChangeText={() => {}}
        placeholder="Search"
        onFocus={onFocus}
        onBlur={onBlur}
      />,
    );
    const unfocused = fieldStyle();
    expect(unfocused).toEqual(expect.objectContaining(flattenStyle(tokens.tokens.inputSurface)));

    await fireEvent(input(), "focus", { nativeEvent: {} });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(fieldStyle()).toEqual(
      expect.objectContaining(flattenStyle(tokens.tokens.inputSurfaceFocused)),
    );

    await fireEvent(input(), "blur", { nativeEvent: {} });
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(fieldStyle()).toEqual(unfocused);
  });

  it("tracks focus without focus / blur callbacks", async () => {
    const tokens = await themeTokens();
    await renderWithTheme(<SearchField value="" onChangeText={() => {}} placeholder="Search" />);
    await fireEvent(input(), "focus", { nativeEvent: {} });
    expect(fieldStyle()).toEqual(
      expect.objectContaining(flattenStyle(tokens.tokens.inputSurfaceFocused)),
    );
    await fireEvent(input(), "blur", { nativeEvent: {} });
    expect(fieldStyle()).toEqual(expect.objectContaining(flattenStyle(tokens.tokens.inputSurface)));
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it("suppresses the square focus outline on the bare input", async () => {
      await renderWithTheme(<SearchField value="" onChangeText={() => {}} placeholder="Search" />);
      expect(inputStyle().outlineStyle).toBe("none");
    });
  });

  describe("on TV", () => {
    usePlatform({ OS: "android", isTV: true });

    it("uses the larger TV field and still clears", async () => {
      const onChangeText = jest.fn();
      await renderWithTheme(
        <SearchField value="isha" onChangeText={onChangeText} placeholder="Search" />,
      );
      await fireEvent.press(screen.getByLabelText(/clear/i));
      expect(onChangeText).toHaveBeenCalledWith("");
      expect(fieldStyle().minHeight).toBe(TvLayout.minFocusTarget);
      expect(fieldStyle().paddingStart).toBe(Spacing.four);
    });
  });
});
