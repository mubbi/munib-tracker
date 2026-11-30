import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { renderHookWithTheme } from "@/test-support/render";

import { useNativeFocusTheme } from "./use-native-focus-theme";

describe("useNativeFocusTheme", () => {
  it("maps the live palette onto the native shield colours", async () => {
    const { result } = await renderHookWithTheme(() => ({
      theme: useNativeFocusTheme(),
      colors: useThemeTokens().colors,
    }));
    const { theme, colors } = result.current;

    expect(theme).toEqual({
      accent: colors.accent,
      accentForeground: colors.accentForeground,
      background: colors.background,
      foreground: colors.foreground,
      muted: colors.mutedForeground,
    });
  });

  it("keeps the same object across re-renders while the palette is unchanged", async () => {
    const { result, rerender } = await renderHookWithTheme(() => useNativeFocusTheme());
    const first = result.current;

    await rerender({});

    expect(result.current).toBe(first);
  });
});
