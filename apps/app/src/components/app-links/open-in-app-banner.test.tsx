import { fireEvent, screen } from "@testing-library/react-native";

import { OpenInAppBanner } from "@/components/app-links/open-in-app-banner";
import i18n from "@/i18n";
import { nativeAppCandidateOs, openInNativeApp } from "@/lib/open-in-app";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/open-in-app", () => ({
  nativeAppCandidateOs: jest.fn(() => null),
  openInNativeApp: jest.fn(),
}));

const mockTheme = { dark: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const result = actual.useThemeTokens();
      return mockTheme.dark ? { ...result, tokens: { ...result.tokens, isDark: true } } : result;
    },
  };
});

const t = (key: string) => i18n.t(key);
const candidateOs = jest.mocked(nativeAppCandidateOs);
const open = jest.mocked(openInNativeApp);

describe("OpenInAppBanner", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTheme.dark = false;
    candidateOs.mockReturnValue(null);
  });

  it("renders nothing outside a phone browser", async () => {
    await renderWithTheme(<OpenInAppBanner path="/circle/join/ABCDEFGH23" />);
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
  });

  it.each([false, true])("hands the link to the native app (dark=%p)", async (dark) => {
    mockTheme.dark = dark;
    candidateOs.mockReturnValue("android");
    await renderWithTheme(<OpenInAppBanner path="/circle/join/ABCDEFGH23" />);

    expect(screen.getByTestId("open-in-app-banner")).toBeTruthy();
    await fireEvent.press(screen.getByText(t("openInApp.action")));
    expect(open).toHaveBeenCalledWith("/circle/join/ABCDEFGH23", "android");
  });

  it("can be dismissed to continue on the web", async () => {
    candidateOs.mockReturnValue("ios");
    await renderWithTheme(<OpenInAppBanner path="/tv-pair?code=AB12" />);

    await fireEvent.press(screen.getByText(t("openInApp.continueHere")));
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});
