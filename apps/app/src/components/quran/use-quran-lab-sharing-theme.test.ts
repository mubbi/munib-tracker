import { toHex6, useQuranLabSharingTheme } from "@/components/quran/use-quran-lab-sharing-theme";
import { pronunciationClient } from "@/stores/quran-pronunciation-store";
import { renderHookWithTheme } from "@/test-support/render";

jest.mock("@/stores/quran-pronunciation-store", () => ({
  pronunciationClient: { setSharingTheme: jest.fn() },
}));

const mockColors = jest.fn<Record<string, string> | null, []>(() => null);
const mockScheme = jest.fn<"light" | "dark" | null, []>(() => null);
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const real = actual.useThemeTokens();
      const colors = mockColors();
      return {
        ...real,
        colors: colors ? { ...real.colors, ...colors } : real.colors,
        scheme: mockScheme() ?? real.scheme,
      };
    },
  };
});

const setSharingTheme = jest.mocked(pronunciationClient.setSharingTheme);

const HEX_COLORS = {
  accent: "#112233",
  card: "#fff",
  background: "#ffffff",
  foreground: "#000000",
  mutedForeground: "#666666",
};

describe("toHex6", () => {
  it.each([
    ["#a1b2c3", "#A1B2C3"],
    ["  #A1B2C3ff ", "#A1B2C3"],
    ["#abc", "#AABBCC"],
  ])("normalises %s to %s", (input, expected) => {
    expect(toHex6(input)).toBe(expected);
  });

  it.each([["rgba(0,0,0,0.5)"], ["red"], ["#abcd"], [""], [undefined]])(
    "returns null for %s",
    (input) => {
      expect(toHex6(input)).toBeNull();
    },
  );
});

describe("useQuranLabSharingTheme", () => {
  beforeEach(() => {
    setSharingTheme.mockClear();
    mockColors.mockReturnValue(null);
    mockScheme.mockReturnValue(null);
  });

  it("hands the SDK the app's light colours", async () => {
    mockColors.mockReturnValue(HEX_COLORS);
    mockScheme.mockReturnValue("light");
    await renderHookWithTheme(() => useQuranLabSharingTheme());
    expect(setSharingTheme).toHaveBeenLastCalledWith({
      accent: "#112233",
      background: "#FFFFFF",
      text: "#000000",
      secondaryText: "#666666",
      dark: false,
    });
  });

  it("falls back to the page background when the card colour isn't hex, and flags dark", async () => {
    mockColors.mockReturnValue({ ...HEX_COLORS, card: "rgba(0,0,0,0.4)", background: "#101010" });
    mockScheme.mockReturnValue("dark");
    await renderHookWithTheme(() => useQuranLabSharingTheme());
    expect(setSharingTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ background: "#101010", dark: true }),
    );
  });

  it.each([
    ["accent", { accent: "red" }],
    ["background", { card: "red", background: "blue" }],
    ["text", { foreground: "rgba(1,2,3,0.5)" }],
    ["secondary text", { mutedForeground: "gray" }],
  ])("clears the theme when the %s colour can't be expressed as hex", async (_name, patch) => {
    mockColors.mockReturnValue({ ...HEX_COLORS, ...patch });
    await renderHookWithTheme(() => useQuranLabSharingTheme());
    expect(setSharingTheme).toHaveBeenLastCalledWith(null);
  });
});
