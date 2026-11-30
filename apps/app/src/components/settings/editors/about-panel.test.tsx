import { fireEvent, screen } from "@testing-library/react-native";
import { openBrowserAsync } from "expo-web-browser";

import en from "@/i18n/en.json";
import { isolateWithSharedReact } from "@/test-support/isolate";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { AboutPanel } from "./about-panel";

jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({})) }));
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/components/share/brand-qr-code",
  () => require("@/test-support/mocks/brand-qr-code").brandQrCodeMock,
);
jest.mock("@/lib/app/resolve-app-version", () => ({ resolveAppVersion: () => "9.9.9" }));

const mockReview = {
  canWriteReview: true,
  openWriteReview: jest.fn(async () => undefined),
  openFeedback: jest.fn(),
};
jest.mock("@/features/reviews/context/ReviewPromptContext", () => ({
  useReviewPrompt: () => mockReview,
}));

const A = en.about;

beforeEach(() => {
  mockReview.canWriteReview = true;
  mockReview.openWriteReview.mockClear();
  mockReview.openFeedback.mockClear();
  jest.mocked(openBrowserAsync).mockClear();
});

describe("AboutPanel", () => {
  it("shows the version, credits, authenticity note and dua", async () => {
    await renderWithTheme(<AboutPanel />);

    expect(screen.getByText(A.version.replace("{{version}}", "9.9.9"))).toBeTruthy();
    expect(screen.getByText("Mubbasher Ahmed Qureshi")).toBeTruthy();
    expect(screen.getByText(A.collaboratorsValue)).toBeTruthy();
    expect(screen.getByText(A.authenticityTitle)).toBeTruthy();
    expect(screen.getByText(A.duaTitle)).toBeTruthy();
  });

  it("opens the store review page and the feedback form", async () => {
    await renderWithTheme(<AboutPanel />);

    await fireEvent.press(screen.getByRole("button", { name: en.settings.rateApp }));
    expect(mockReview.openWriteReview).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: en.settings.sendFeedback }));
    expect(mockReview.openFeedback).toHaveBeenCalled();
  });

  it("hides Rate where there is no store to review in", async () => {
    mockReview.canWriteReview = false;
    await renderWithTheme(<AboutPanel />);

    expect(screen.queryByRole("button", { name: en.settings.rateApp })).toBeNull();
    expect(screen.getByRole("button", { name: en.settings.sendFeedback })).toBeTruthy();
  });

  it("opens the policy, terms and author website in the in-app browser", async () => {
    await renderWithTheme(<AboutPanel />);

    await fireEvent.press(screen.getByRole("button", { name: A.privacyPolicy }));
    await fireEvent.press(screen.getByRole("button", { name: A.termsOfService }));
    await fireEvent.press(screen.getByRole("link", { name: "mubbi.me" }));

    expect(jest.mocked(openBrowserAsync).mock.calls.map(([url]) => url)).toEqual([
      "https://munibtracker.app/privacy",
      "https://munibtracker.app/terms",
      "https://mubbi.me",
    ]);
  });

  it("uses the configured site URL when one is set", async () => {
    const previous = process.env.EXPO_PUBLIC_SITE_URL;
    process.env.EXPO_PUBLIC_SITE_URL = "https://staging.example.test";
    const shared = {
      "@/providers/theme-provider": require("@/providers/theme-provider"),
      "react-i18next": require("react-i18next"),
    };
    let Panel!: typeof AboutPanel;
    try {
      Panel = isolateWithSharedReact(() => {
        for (const [name, mod] of Object.entries(shared)) jest.doMock(name, () => mod);
        return (require("./about-panel") as typeof import("./about-panel")).AboutPanel;
      });
    } finally {
      if (previous === undefined) delete process.env.EXPO_PUBLIC_SITE_URL;
      else process.env.EXPO_PUBLIC_SITE_URL = previous;
    }
    await renderWithTheme(<Panel />);

    await fireEvent.press(screen.getByRole("button", { name: A.privacyPolicy }));

    const browser = jest.requireMock("expo-web-browser") as { openBrowserAsync: jest.Mock };
    expect(browser.openBrowserAsync).toHaveBeenCalledWith("https://staging.example.test/privacy");
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("has no feedback form and shows links as a QR code to scan", async () => {
      await renderWithTheme(<AboutPanel />);

      expect(screen.queryByRole("button", { name: en.settings.sendFeedback })).toBeNull();
      expect(screen.queryByTestId("sheet")).toBeNull();

      await fireEvent.press(screen.getByRole("button", { name: A.termsOfService }));

      expect(openBrowserAsync).not.toHaveBeenCalled();
      expect(screen.getByText(A.scanOnPhoneTv)).toBeTruthy();
      expect(screen.getByText(/^qr:\d+:https:\/\/munibtracker\.app\/terms$/)).toBeTruthy();
      expect(screen.getByText("munibtracker.app/terms")).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: en.common.done }));
      expect(screen.queryByText(A.scanOnPhoneTv)).toBeNull();
    });

    it("shows the author website as a QR too, closable from the sheet", async () => {
      await renderWithTheme(<AboutPanel />);

      await fireEvent.press(screen.getByRole("link", { name: "mubbi.me" }));
      expect(screen.getByText(/^qr:\d+:https:\/\/mubbi\.me$/)).toBeTruthy();

      await fireEvent.press(screen.getByTestId("sheet-close"));
      expect(screen.queryByText(A.scanOnPhoneTv)).toBeNull();
    });
  });
});
