import { screen } from "@testing-library/react-native";

import { PinShell } from "@/features/pin-lock/components/pin-shell";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-blur", () => require("@/test-support/mocks/expo-blur").expoBlurMock);

const mockDark = { value: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const value = actual.useThemeTokens();
      return mockDark.value ? { ...value, scheme: "dark" } : value;
    },
  };
});

const HIDDEN = { includeHiddenElements: true } as const;

describe("PinShell backdrop", () => {
  afterEach(() => {
    mockDark.value = false;
  });

  it.each([
    [true, "dark"],
    [false, "light"],
  ])("dark scheme %p → %s blur", async (dark, tint) => {
    mockDark.value = dark;
    await renderWithTheme(<PinShell title="Enter PIN" subtitle="Six digits" />);
    expect(screen.getByTestId("blur-view", HIDDEN).props.tint).toBe(tint);
  });
});
