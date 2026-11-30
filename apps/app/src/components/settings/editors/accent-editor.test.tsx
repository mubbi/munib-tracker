import { fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { defined } from "@/test-support/assert";
import { isolateWithSharedReact } from "@/test-support/isolate";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { AccentEditor, isAccentAdjusted } from "./accent-editor";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const mockSetAccentColor = jest.fn();
const mockSetCustomAccent = jest.fn();
const mockTheme: {
  customAccent: string | null;
  accentColorId: string;
  scheme: "dark" | "light";
} = { customAccent: null, accentColorId: "forest", scheme: "dark" };
jest.mock("@/components/ui/inline-custom-color-picker", () => {
  const { Text } = require("react-native");
  return {
    InlineCustomColorPicker: jest.fn(({ value }: { value: string }) => (
      <Text testID="inline-picker">{value}</Text>
    )),
  };
});
jest.mock("@/hooks/use-theme-tokens", () => ({
  useThemeTokens: () => {
    const { resolveTheme } = require("@munib-tracker/theme/resolve");
    const { resolveCustomAccentTheme } = require("@/lib/boot/resolved-accent");
    const { computeThemeTokens } = require("@/lib/theme-tokens");
    const scheme = mockTheme.scheme;
    const base = resolveTheme(scheme, scheme, "forest");
    const custom = mockTheme.customAccent;
    const colors = custom ? resolveCustomAccentTheme(base, scheme, custom) : base;
    return {
      colors,
      tokens: computeThemeTokens(colors, scheme),
      scheme,
      accentColorId: mockTheme.accentColorId,
      customAccent: custom,
      colorMode: "dark",
      isReady: true,
      setColorMode: jest.fn(),
      setAccentColor: mockSetAccentColor,
      setCustomAccent: mockSetCustomAccent,
    };
  },
}));

beforeEach(() => {
  mockTheme.customAccent = null;
  mockTheme.accentColorId = "forest";
  mockTheme.scheme = "dark";
  jest.clearAllMocks();
});

describe("isAccentAdjusted", () => {
  it("is true only when the shown accent differs from the stored custom hex", () => {
    expect(isAccentAdjusted(null, "#123456")).toBe(false);
    expect(isAccentAdjusted("#3B82F6", "#3b82f6")).toBe(false);
    expect(isAccentAdjusted("#0C390F", "#2fa838")).toBe(true);
  });
});

describe("AccentEditor", () => {
  it("shows the 12 presets in one row plus a More swatch, no inline palette", async () => {
    await renderWithTheme(<AccentEditor />);

    expect(screen.getAllByTestId(/^accent-preset-/)).toHaveLength(12);
    expect(screen.getByLabelText(en.appearance.moreColors)).toBeTruthy();
    // The 36-colour palette and custom picker live in the sheet.
    expect(screen.queryByText(en.appearance.accentAllColors)).toBeNull();
  });

  it("selects a preset", async () => {
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByTestId("accent-preset-rose"));

    expect(mockSetAccentColor).toHaveBeenCalledWith("rose");
  });

  it("opens the named More sheet with the palette and a hex field", async () => {
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));

    expect(screen.getByText(en.appearance.accentAllColors)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("#FF6B6B"));
    expect(mockSetCustomAccent).toHaveBeenLastCalledWith("#FF6B6B");
    const hex = screen.getByLabelText(en.appearance.hexLabel);
    await fireEvent.changeText(hex, "1e6b4f");
    await fireEvent(hex, "submitEditing");
    expect(mockSetCustomAccent).toHaveBeenLastCalledWith("#1e6b4f");
  });

  it("flags a too-dark custom accent as adjusted for readability (stored hex unchanged)", async () => {
    mockTheme.customAccent = "#0C390F";
    await renderWithTheme(<AccentEditor />);

    expect(screen.getByTestId("accent-adjusted-note")).toBeTruthy();
    expect(screen.getByText("#0C390F")).toBeTruthy();
    expect(mockSetCustomAccent).not.toHaveBeenCalled();
  });

  it("shows no note for a readable custom accent", async () => {
    mockTheme.customAccent = "#3B82F6";
    await renderWithTheme(<AccentEditor />);

    expect(screen.queryByTestId("accent-adjusted-note")).toBeNull();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("keeps one preset row and no custom picker", async () => {
      await renderWithTheme(<AccentEditor />);

      expect(screen.getAllByTestId(/^accent-preset-/)).toHaveLength(12);
      expect(screen.queryByLabelText(en.appearance.moreColors)).toBeNull();
    });
  });
});

describe("AccentEditor edge cases", () => {
  const swatchDotColor = (testID: string) => {
    const target = screen.getByTestId(testID);
    // PressableScale › ring View › dot View
    const filled = target
      .queryAll((n) => n.type === "View")
      .map((n) => flattenStyle(n.props.style).backgroundColor)
      .filter(Boolean);
    return filled[0];
  };

  it("names the selected preset", async () => {
    await renderWithTheme(<AccentEditor />);
    expect(screen.getByText("Forest")).toBeTruthy();
  });

  it("falls back to the raw id for an unknown preset", async () => {
    mockTheme.accentColorId = "retired-accent";
    await renderWithTheme(<AccentEditor />);
    expect(screen.getByText("retired-accent")).toBeTruthy();
  });

  it("shows an unparsable stored custom accent as typed, upper-cased", async () => {
    mockTheme.customAccent = "teal";
    await renderWithTheme(<AccentEditor />);
    expect(screen.getByText("TEAL")).toBeTruthy();
  });

  it("draws the light-scheme swatch colours in light mode", async () => {
    mockTheme.scheme = "light";
    await renderWithTheme(<AccentEditor />);
    expect(swatchDotColor("accent-preset-forest")).toBe("#2E7D32");
  });

  it("draws the dark-scheme swatch colours in dark mode", async () => {
    await renderWithTheme(<AccentEditor />);
    expect(swatchDotColor("accent-preset-forest")).toBe("#66BB6A");
  });

  it("closing the sheet discards an unsaved hex draft", async () => {
    mockTheme.customAccent = "#3B82F6";
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    await fireEvent.changeText(screen.getByLabelText(en.appearance.hexLabel), "#12");
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText(en.appearance.accentAllColors)).toBeNull();

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    expect(screen.getByLabelText(en.appearance.hexLabel).props.value).toBe("#3B82F6");
    expect(mockSetCustomAccent).not.toHaveBeenCalled();
  });

  it("flags an invalid hex draft and does not apply it", async () => {
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    const hex = screen.getByLabelText(en.appearance.hexLabel);
    await fireEvent.changeText(hex, "#zz");
    await fireEvent(hex, "blur");

    expect(screen.getByText(en.appearance.hexInvalid)).toBeTruthy();
    expect(mockSetCustomAccent).not.toHaveBeenCalled();
  });

  it("Done applies a #-prefixed draft and closes the sheet", async () => {
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    await fireEvent.changeText(screen.getByLabelText(en.appearance.hexLabel), "#ABCDEF");
    await fireEvent.press(screen.getByRole("button", { name: en.settingsPanel.done }));

    expect(mockSetCustomAccent).toHaveBeenCalledWith("#abcdef");
    expect(screen.queryByText(en.appearance.accentAllColors)).toBeNull();
  });

  it("Done without a draft just closes the sheet", async () => {
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    await fireEvent.press(screen.getByRole("button", { name: en.settingsPanel.done }));

    expect(mockSetCustomAccent).not.toHaveBeenCalled();
    expect(screen.queryByText(en.appearance.accentAllColors)).toBeNull();
  });

  it("writes the colour chosen in the custom picker", async () => {
    const { InlineCustomColorPicker } = jest.requireMock(
      "@/components/ui/inline-custom-color-picker",
    ) as { InlineCustomColorPicker: jest.Mock };
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    const { onChange } = defined(InlineCustomColorPicker.mock.lastCall, "picker render")[0] as {
      onChange: (hex: string) => void;
    };
    onChange("#112233");

    expect(mockSetCustomAccent).toHaveBeenCalledWith("#112233");
  });

  it("repeats the readability note inside the sheet for an adjusted accent", async () => {
    mockTheme.customAccent = "#0C390F";
    await renderWithTheme(<AccentEditor />);

    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));

    expect(screen.getAllByText(en.appearance.accentAdjusted)).toHaveLength(2);
  });

  describe("on Android", () => {
    usePlatform({ OS: "android" });

    it("uses the default keyboard for the hex field", async () => {
      await renderWithTheme(<AccentEditor />);
      await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
      expect(screen.getByLabelText(en.appearance.hexLabel).props.keyboardType).toBe("default");
    });
  });

  it("uses the ASCII keyboard for the hex field on iOS", async () => {
    await renderWithTheme(<AccentEditor />);
    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));
    expect(screen.getByLabelText(en.appearance.hexLabel).props.keyboardType).toBe("ascii-capable");
  });

  it("outside tests, loads the custom picker lazily behind a skeleton", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    // Fresh copy of the editor (it picks the picker at import time) that still
    // shares this file's React, theme context and i18n instance.
    const shared = {
      "@/providers/theme-provider": require("@/providers/theme-provider"),
      "react-i18next": require("react-i18next"),
    };
    let Lazy!: typeof AccentEditor;
    try {
      Lazy = isolateWithSharedReact(() => {
        for (const [name, mod] of Object.entries(shared)) jest.doMock(name, () => mod);
        return (require("./accent-editor") as typeof import("./accent-editor")).AccentEditor;
      });
    } finally {
      process.env.NODE_ENV = previous;
    }
    await renderWithTheme(<Lazy />);
    await fireEvent.press(screen.getByLabelText(en.appearance.moreColors));

    expect(await screen.findByTestId("inline-picker")).toBeTruthy();
  });
});
