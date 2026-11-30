import { screen } from "@testing-library/react-native";
import type { TestInstance } from "test-renderer";

import { PinKeypad } from "@/features/pin-lock/components/pin-keypad";
import { useIsRTL } from "@/lib/rtl";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: jest.fn(() => false),
}));

type SymbolProps = { name: { ios: string }; style?: unknown };

/** Props of the first composite below `host` whose `name` is a per-platform symbol map. */
function symbolPropsUnder(host: TestInstance): SymbolProps {
  const stack = [host.unstable_fiber];
  while (stack.length > 0) {
    const fiber = stack.pop();
    if (!fiber) continue;
    const props = fiber.memoizedProps as Partial<SymbolProps> | null;
    if (props?.name && typeof props.name === "object" && "ios" in props.name) {
      return props as SymbolProps;
    }
    if (fiber.sibling && fiber !== host.unstable_fiber) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  throw new Error("No symbol under the host");
}

async function renderBackspaceSymbol() {
  await renderWithTheme(<PinKeypad onDigit={jest.fn()} onBackspace={jest.fn()} />);
  const backspace = screen.getByLabelText("Backspace");
  return { backspace, symbol: symbolPropsUnder(backspace) };
}

describe("PinKeypad backspace in RTL", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.mocked(useIsRTL).mockReturnValue(true);
  });

  afterEach(() => {
    jest.mocked(useIsRTL).mockReturnValue(false);
  });

  it("uses iOS's mirrored symbol without flipping it", async () => {
    onPlatform({ OS: "ios" });
    const { symbol } = await renderBackspaceSymbol();
    expect(symbol.name.ios).toBe("delete.right");
    expect(symbol.style).toBeUndefined();
  });

  it("flips Material's glyph elsewhere", async () => {
    onPlatform({ OS: "android" });
    const { symbol } = await renderBackspaceSymbol();
    expect(flattenStyle(symbol.style)).toEqual({ transform: [{ scaleX: -1 }] });
  });

  it("keeps the left-pointing symbol in LTR", async () => {
    jest.mocked(useIsRTL).mockReturnValue(false);
    onPlatform({ OS: "android" });
    const { symbol } = await renderBackspaceSymbol();
    expect(symbol.name.ios).toBe("delete.left");
    expect(symbol.style).toBeUndefined();
  });
});
