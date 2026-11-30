import type { TajweedSegment } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { TajweedText } from "@/components/quran/tajweed-text";
import { getTajweedRule } from "@/constants/tajweed";
import { ancestorProps } from "@/test-support/fiber";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const real = actual.useThemeTokens();
      return mockDark ? { ...real, tokens: { ...real.tokens, isDark: true } } : real;
    },
  };
});

const LABEL = "Ghunnah — Nasal sound — 2 beats";
const segments: TajweedSegment[] = [{ text: "بِسْ", rule: "ghunnah" }, { text: "مِ" }];

/** Style of the floating rule pill (the `accessibilityRole="text"` view around the label). */
function tooltipStyle() {
  const props = ancestorProps<{ style: unknown }>(
    screen.getByText(LABEL),
    (candidate) => candidate.accessibilityRole === "text" && candidate.style != null,
  );
  return flattenStyle(props.style as never);
}

async function renderTajweed() {
  await renderWithTheme(<TajweedText fallback="بِسْمِ" fontSize={24} segments={segments} />);
}

function installMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: jest.fn(() => ({
      matches,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
}

describe("TajweedText (dark theme and fine pointer)", () => {
  afterEach(() => {
    mockDark = false;
  });

  it("uses the rule's dark colour and the dark tooltip surface", async () => {
    mockDark = true;
    await renderTajweed();
    const segment = screen.getByLabelText(LABEL);
    const rule = getTajweedRule("ghunnah");
    expect(flattenStyle(segment.props.style).color).toBe(rule?.colorDark);

    await fireEvent.press(segment);
    expect(tooltipStyle().shadowOpacity).toBe(0.45);
  });

  it("uses the rule's light colour and the light tooltip surface", async () => {
    await renderTajweed();
    const segment = screen.getByLabelText(LABEL);
    expect(flattenStyle(segment.props.style).color).toBe(getTajweedRule("ghunnah")?.colorLight);
    await fireEvent.press(segment);
    expect(tooltipStyle().shadowOpacity).toBe(0.18);
  });

  it("ignores taps on web with a fine pointer (hover shows the rule instead)", async () => {
    installMatchMedia(true);
    const restore = setPlatform({ OS: "web" });
    try {
      await renderTajweed();
      const segment = await screen.findByLabelText(LABEL);
      expect(segment.props.accessibilityHint).not.toBe(undefined);
      await fireEvent.press(segment);
      expect(screen.queryByText(LABEL)).toBeNull();
    } finally {
      restore();
    }
  });
});
