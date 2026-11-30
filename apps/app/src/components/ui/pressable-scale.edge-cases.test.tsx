import { act, screen } from "@testing-library/react-native";
import { Text, type ViewStyle } from "react-native";

import { PressableScale } from "@/components/ui/pressable-scale";
import { withAlpha } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { pressableProps as pressablePropsOf } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const mockDark = { value: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const value = actual.useThemeTokens();
      return mockDark.value ? { ...value, tokens: { ...value.tokens, isDark: true } } : value;
    },
  };
});

type Props = Parameters<typeof PressableScale>[0];
type PressableState = { pressed: boolean; hovered?: boolean; focused?: boolean };
type PressableProps = {
  style: (state: PressableState) => ViewStyle;
  onHoverIn: (event: object) => void;
  onHoverOut: (event: object) => void;
};

const renderPressable = (props: Partial<Props> = {}) =>
  renderWithTheme(
    <PressableScale accessibilityLabel="Target" onPress={jest.fn()} {...props}>
      <Text>Child</Text>
    </PressableScale>,
  );

const pressableProps = () => pressablePropsOf<PressableProps>(screen.getByLabelText("Target"));
const styleFor = (state: Partial<PressableState> = {}) =>
  flattenStyle(pressableProps().style({ pressed: false, ...state }));

beforeEach(() => {
  mockDark.value = false;
});

describe("PressableScale refs", () => {
  it("hands the host node to a callback ref and clears it on unmount", async () => {
    const ref = jest.fn();
    const view = await renderPressable({ ref } as Partial<Props>);

    expect(ref).toHaveBeenLastCalledWith(expect.anything());
    expect(ref.mock.lastCall?.[0]).not.toBeNull();

    await view.unmount();
    expect(ref).toHaveBeenLastCalledWith(null);
  });
});

describe("PressableScale on web — hover", () => {
  usePlatform({ OS: "web" });

  it("forwards hover-out without tracking native hover state", async () => {
    const onHoverIn = jest.fn();
    const onHoverOut = jest.fn();
    await renderPressable({ onHoverIn, onHoverOut });

    await act(async () => pressableProps().onHoverIn({}));
    await act(async () => pressableProps().onHoverOut({}));

    expect(onHoverIn).toHaveBeenCalledTimes(1);
    expect(onHoverOut).toHaveBeenCalledTimes(1);
    // Web hover comes from RNW's `hovered` state, never the native flag.
    expect(styleFor().filter).toBeUndefined();
  });

  it("brightens painted surfaces more strongly in dark mode", async () => {
    mockDark.value = true;
    await renderPressable({ style: { backgroundColor: "#123456" } });

    expect(styleFor({ hovered: true }).filter).toBe("brightness(1.1)");
  });

  it("darkens painted surfaces slightly in light mode", async () => {
    await renderPressable({ style: { backgroundColor: "#123456" } });

    expect(styleFor({ hovered: true }).filter).toBe("brightness(0.97)");
  });
});

describe("PressableScale on TV — focus glow", () => {
  usePlatform({ isTV: true });

  const focusRing = async () => {
    const { result } = await renderHookWithTheme(() => useThemeTokens());
    return result.current.tokens.focusRing;
  };

  it("uses a stronger glow in dark mode", async () => {
    const ring = await focusRing();
    mockDark.value = true;
    await renderPressable();

    expect(styleFor({ focused: true }).boxShadow).toContain(withAlpha(ring, 0.5));
  });

  it("uses a softer glow in light mode", async () => {
    const ring = await focusRing();
    await renderPressable();

    expect(styleFor({ focused: true }).boxShadow).toContain(withAlpha(ring, 0.35));
  });
});
