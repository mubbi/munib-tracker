import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ViewStyle } from "react-native";

import { TabletRail, WideAppTabs } from "@/components/app-tabs-wide";
import { ancestorProps, pressableProps } from "@/test-support/fiber";
import { resetExpoRouterMock, setMockPathname } from "@/test-support/mocks/expo-router";
import { resetExpoRouterUiMock } from "@/test-support/mocks/expo-router-ui";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("expo-router/ui", () => require("@/test-support/mocks/expo-router-ui").expoRouterUiMock);
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const result = actual.useThemeTokens();
      return mockDark ? { ...result, tokens: { ...result.tokens, isDark: true } } : result;
    },
  };
});

type HoverProps = { onHoverIn: () => void; onHoverOut: () => void };

const railTab = (label: string) => screen.getByRole("tab", { name: label });
const railStyle = () => flattenStyle(screen.getByTestId("tablet-rail").props.style);
/** The rail item's `PressableScale` props (its hover handlers and row style). */
const itemProps = (label: string) =>
  ancestorProps<HoverProps & { style: unknown }>(
    railTab(label),
    (props) => props.haptic === "selection" && typeof props.onHoverIn === "function",
  );
const rowBackground = (label: string) => flattenStyle(itemProps(label).style).backgroundColor;

beforeEach(() => {
  mockDark = false;
  resetExpoRouterUiMock();
  resetExpoRouterMock();
});

describe("TabletRail hover and theme", () => {
  it("highlights an inactive row while a pointer hovers it", async () => {
    setMockPathname("/");
    await renderWithTheme(<TabletRail width={232} expanded />);
    expect(rowBackground("Tracker")).toBeUndefined();

    await act(async () => itemProps("Tracker").onHoverIn());
    const hovered = rowBackground("Tracker");
    expect(hovered).toBeDefined();
    expect(hovered).not.toBe(rowBackground("Home"));

    await act(async () => itemProps("Tracker").onHoverOut());
    expect(rowBackground("Tracker")).toBeUndefined();
  });

  it("uses a different card wash in dark mode", async () => {
    await renderWithTheme(<TabletRail width={96} expanded={false} />);
    const light = railStyle().backgroundColor;
    await screen.unmount();

    mockDark = true;
    await renderWithTheme(<TabletRail width={96} expanded={false} />);
    expect(railStyle().backgroundColor).toBeDefined();
    expect(railStyle().backgroundColor).not.toBe(light);
  });
});

describe("WideAppTabs on TV", () => {
  usePlatform({ isTV: true });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const tvTab = (label: string) => screen.getByRole("tab", { name: label });
  const focusRing = () =>
    flattenStyle(
      pressableProps<{ style: (s: object) => ViewStyle[] }>(tvTab("Home")).style({
        pressed: false,
        focused: true,
      }),
    ).backgroundColor;

  it("tints the D-pad focus ring differently in dark mode", async () => {
    await renderWithTheme(<WideAppTabs />);
    const light = focusRing();
    await screen.unmount();

    mockDark = true;
    await renderWithTheme(<WideAppTabs />);
    expect(focusRing()).toBeDefined();
    expect(focusRing()).not.toBe(light);
  });

  it("drops a pending rail collapse on unmount", async () => {
    await renderWithTheme(<WideAppTabs />);
    await fireEvent(tvTab("Home"), "focus");
    await fireEvent(tvTab("Home"), "blur");
    const clearSpy = jest.spyOn(globalThis, "clearTimeout");

    await screen.unmount();

    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });
});
