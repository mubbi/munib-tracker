import { act, screen } from "@testing-library/react-native";
import { AccessibilityInfo, PanResponder, type PanResponderCallbacks, Text } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { Sheet } from "@/components/ui/sheet";
import { withAlpha } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { defined } from "@/test-support/assert";
import { setMockLiquidGlass } from "@/test-support/mocks/glass-surface";
import { usePlatform } from "@/test-support/platform";
import { queryHostsByType } from "@/test-support/queries";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock(
  "@/components/ui/glass-surface",
  () => require("@/test-support/mocks/glass-surface").glassSurfaceMock,
);
jest.mock(
  "expo-glass-effect",
  () => require("@/test-support/mocks/expo-glass-effect").expoGlassEffectMock,
);
jest.mock("expo-blur", () => require("@/test-support/mocks/expo-blur").expoBlurMock);

const mockDark = { value: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const value = actual.useThemeTokens();
      return mockDark.value
        ? { ...value, scheme: "dark", tokens: { ...value.tokens, isDark: true } }
        : value;
    },
  };
});

type SheetProps = Parameters<typeof Sheet>[0];

/** The card is `accessibilityViewIsModal`, which hides its siblings from RNTL queries. */
const hidden = { includeHiddenElements: true };

async function renderSheet(props: Partial<SheetProps> = {}) {
  const onClose = jest.fn();
  const ui = (overrides: Partial<SheetProps> = {}) => (
    <Sheet visible onClose={onClose} accessibilityLabel="Dialog" {...props} {...overrides}>
      <Text>Sheet body</Text>
    </Sheet>
  );
  const view = await renderWithTheme(ui());
  return { onClose, rerender: (o: Partial<SheetProps>) => view.rerender(ui(o)) };
}

const cardBackground = () =>
  flattenStyle(screen.getByLabelText("Dialog", hidden).props.style).backgroundColor;

async function cardColor() {
  const { result } = await renderHookWithTheme(() => useThemeTokens());
  return result.current.colors.card;
}

beforeEach(() => {
  mockDark.value = false;
});
afterEach(() => {
  setMockLiquidGlass(false);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("Sheet card wash", () => {
  it.each([
    [false, false, 0.58],
    [false, true, 0.48],
    [true, false, 0.38],
    [true, true, 0.28],
  ])("liquid glass %s, dark %s → %s alpha", async (glass, dark, alpha) => {
    setMockLiquidGlass(glass);
    const card = await cardColor();
    mockDark.value = dark;
    await renderSheet({ variant: "bottom" });

    expect(cardBackground()).toBe(withAlpha(card, alpha));
  });
});

describe("Sheet frost in dark mode", () => {
  beforeEach(() => {
    mockDark.value = true;
  });

  it("uses the dark chrome material for native blur", async () => {
    await renderSheet({ variant: "bottom" });

    expect(screen.getByTestId("blur-view", hidden).props.tint).toBe("systemChromeMaterialDark");
  });

  it("uses the light chrome material otherwise", async () => {
    mockDark.value = false;
    await renderSheet({ variant: "bottom" });

    expect(screen.getByTestId("blur-view", hidden).props.tint).toBe("systemChromeMaterialLight");
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    const frostWith = (color: string) =>
      screen.container.queryAll(
        (node) =>
          typeof node.type === "string" &&
          flattenStyle(node.props.style).backgroundColor === color &&
          flattenStyle(node.props.style).backdropFilter != null,
      );

    it("tints the CSS frost black", async () => {
      await renderSheet({ variant: "bottom" });

      expect(frostWith(withAlpha("#000000", 0.08))).toHaveLength(1);
    });

    it("tints the CSS frost white in light mode", async () => {
      mockDark.value = false;
      await renderSheet({ variant: "bottom" });

      expect(frostWith(withAlpha("#ffffff", 0.08))).toHaveLength(1);
    });
  });
});

describe("Sheet drag release when the caller does close it", () => {
  let config: PanResponderCallbacks;
  beforeEach(() => {
    const create = PanResponder.create.bind(PanResponder);
    jest.spyOn(PanResponder, "create").mockImplementation((next) => {
      config = next;
      return create(next);
    });
  });

  it("does not re-dock a card that is already closing", async () => {
    jest.useFakeTimers();
    const { onClose, rerender } = await renderSheet({ variant: "bottom" });

    await act(async () => {
      config.onPanResponderRelease?.({} as never, { dx: 0, dy: 120, vy: 0 } as never);
    });
    await rerender({ visible: false });
    const timing = jest.spyOn(Reanimated, "withTiming");
    await act(async () => {
      jest.runOnlyPendingTimers();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(timing).not.toHaveBeenCalled();
  });
});

describe("Sheet native focus return", () => {
  // The test renderer has no native tags, so stand in for the host node lookup.
  let findNode: jest.SpyInstance;
  let focus: jest.SpyInstance;
  beforeEach(() => {
    findNode = jest.spyOn(require("react-native"), "findNodeHandle").mockReturnValue(42);
    // RN's Jest setup already mocks AccessibilityInfo, so spying returns that mock: clear it.
    focus = jest.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
    focus.mockClear();
  });

  const close = async (props: Partial<SheetProps>) => {
    jest.useFakeTimers();
    const { rerender } = await renderSheet(props);
    await rerender({ visible: false });
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
  };

  it("moves screen-reader focus to returnFocusRef after the exit fade", async () => {
    const trigger = { current: { focus: jest.fn() } };
    await close({ returnFocusRef: trigger });

    expect(findNode).toHaveBeenCalledWith(trigger.current);
    expect(focus).toHaveBeenCalledWith(42);
  });

  it("skips screen-reader focus when the ref has no native node", async () => {
    findNode.mockReturnValue(null);
    await close({ returnFocusRef: { current: { focus: jest.fn() } } });

    expect(focus).not.toHaveBeenCalled();
  });

  it("does nothing without a returnFocusRef", async () => {
    await close({});

    expect(findNode).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("Sheet web focus return", () => {
  usePlatform({ OS: "web" });

  class FakeElement {
    focus = jest.fn();
  }
  const g = globalThis as { document?: unknown; HTMLElement?: unknown };
  let body: FakeElement;
  let doc: { activeElement: unknown; body: FakeElement; contains: jest.Mock };

  beforeEach(() => {
    body = new FakeElement();
    doc = {
      activeElement: null,
      body,
      contains: jest.fn(() => true),
      // Theme provider writes CSS variables on web.
      ...{ documentElement: { style: { setProperty: () => {} } } },
    };
    g.document = doc;
    g.HTMLElement = FakeElement;
  });
  afterEach(() => {
    delete g.document;
    delete g.HTMLElement;
  });

  /** Opens with `opener` focused, closes, then the Modal reports its dismissal. */
  async function openAndDismiss(opener: unknown, props: Partial<SheetProps> = {}) {
    doc.activeElement = opener;
    const { rerender } = await renderSheet(props);
    // The Jest Modal stops rendering once hidden, so keep its dismissal callback.
    const onDismiss = defined(queryHostsByType("Modal")[0], "modal").props.onDismiss;
    await rerender({ visible: false });
    return async (activeAfterClose: unknown) => {
      doc.activeElement = activeAfterClose;
      await act(async () => {
        onDismiss();
      });
    };
  }

  it("returns focus to the opener when it was lost to the body", async () => {
    const opener = new FakeElement();
    const dismiss = await openAndDismiss(opener);
    await dismiss(body);

    expect(opener.focus).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the opener when nothing is focused", async () => {
    const opener = new FakeElement();
    const dismiss = await openAndDismiss(opener);
    await dismiss(null);

    expect(opener.focus).toHaveBeenCalledTimes(1);
  });

  it("leaves focus alone when something else holds it", async () => {
    const opener = new FakeElement();
    const dismiss = await openAndDismiss(opener);
    await dismiss(new FakeElement());

    expect(opener.focus).not.toHaveBeenCalled();
  });

  it("skips an opener that has left the document", async () => {
    const opener = new FakeElement();
    const dismiss = await openAndDismiss(opener);
    doc.contains.mockReturnValue(false);
    await dismiss(body);

    expect(opener.focus).not.toHaveBeenCalled();
  });

  it.each([
    ["the body", () => body],
    ["a non-element", () => ({ focus: jest.fn() })],
  ])("remembers no opener when %s had focus", async (_, active) => {
    const previous = active();
    const dismiss = await openAndDismiss(previous);
    await dismiss(body);

    expect(body.focus).not.toHaveBeenCalled();
    expect((previous as FakeElement).focus).not.toHaveBeenCalled();
  });

  it("prefers an explicit returnFocusRef", async () => {
    const opener = new FakeElement();
    const trigger = { current: { focus: jest.fn() } };
    const dismiss = await openAndDismiss(opener, { returnFocusRef: trigger });
    await dismiss(body);

    expect(trigger.current.focus).toHaveBeenCalledTimes(1);
    expect(opener.focus).not.toHaveBeenCalled();
  });

  it("does nothing once the document is gone", async () => {
    const opener = new FakeElement();
    const dismiss = await openAndDismiss(opener);
    delete g.document;
    await dismiss(body);

    expect(opener.focus).not.toHaveBeenCalled();
  });
});
