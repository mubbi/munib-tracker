import { fireEvent, screen } from "@testing-library/react-native";

import { ScreenErrorBoundary } from "@/components/navigation/screen-error-boundary";
import { renderWithTheme } from "@/test-support/render";

const mockCapture = jest.fn();
const mockGoBack = jest.fn();
let mockPathname = "/hadith/bukhari";

jest.mock("@/lib/sentry", () => ({
  captureAppException: (...args: unknown[]) => mockCapture(...args),
}));
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }));
jest.mock("@/lib/navigation", () => ({ useGoBack: () => mockGoBack }));
jest.mock("@/components/screen-layout", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    ScreenLayout: ({
      title,
      onBack,
      children,
    }: {
      title: string;
      onBack?: () => void;
      children: unknown;
    }) => (
      <View>
        <Text>{title}</Text>
        {onBack ? <Pressable accessibilityLabel="back" onPress={onBack} /> : null}
        {children}
      </View>
    ),
  };
});

function apiError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { name: "ApiError", status });
}

describe("ScreenErrorBoundary", () => {
  beforeEach(() => {
    mockCapture.mockClear();
    mockGoBack.mockClear();
    mockPathname = "/hadith/bukhari";
  });

  it("shows an inline retry card inside the screen chrome and reports the bug", async () => {
    const error = new Error("boom");
    const retry = jest.fn(async () => undefined);
    await renderWithTheme(<ScreenErrorBoundary error={error} retry={retry} />);

    expect(mockCapture).toHaveBeenCalledWith(error, { tags: { boundary: "screen" } });
    expect(screen.getByText("Couldn't open this")).toBeTruthy();
    expect(
      screen.getByText(
        "This part of the app ran into a problem. Your saved data is safe — try again.",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("back"));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it("explains a lost connection without reporting it", async () => {
    await renderWithTheme(
      <ScreenErrorBoundary error={new TypeError("Network request failed")} retry={jest.fn()} />,
    );
    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("blames the Munib Tracker server for a 5xx", async () => {
    await renderWithTheme(<ScreenErrorBoundary error={apiError(503)} retry={jest.fn()} />);
    expect(
      screen.getByText(
        "Something went wrong on the Munib Tracker server. Please try again in a moment.",
      ),
    ).toBeTruthy();
  });

  it("has no back button on Home", async () => {
    mockPathname = "/";
    await renderWithTheme(<ScreenErrorBoundary error={new Error("boom")} retry={jest.fn()} />);
    expect(screen.queryByLabelText("back")).toBeNull();
  });
});
