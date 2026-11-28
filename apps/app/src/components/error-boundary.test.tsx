import fs from "node:fs";
import path from "node:path";

import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { ErrorBoundary, ErrorFallback } from "@/components/error-boundary";
import { recordReviewErrorMarker } from "@/features/reviews/lib/reviewEngagementBridge";
import { captureAppException } from "@/lib/sentry";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest.mock("@/features/reviews/lib/reviewEngagementBridge", () => ({
  recordReviewErrorMarker: jest.fn(),
}));

let shouldThrow = true;
function Flaky() {
  if (shouldThrow) throw new Error("boom");
  return <Text>Recovered</Text>;
}

function Offline(): never {
  throw new TypeError("Network request failed");
}

beforeEach(() => {
  shouldThrow = true;
  jest.clearAllMocks();
  // React logs caught render errors; keep the test output clean.
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("ErrorBoundary", () => {
  it("renders children when nothing throws", async () => {
    shouldThrow = false;
    await renderWithTheme(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Recovered")).toBeTruthy();
  });

  it("shows the calm fallback and reports the error", async () => {
    await renderWithTheme(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("button")).toBeTruthy();
    expect(recordReviewErrorMarker).toHaveBeenCalled();
    expect(captureAppException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "boom" }),
      expect.objectContaining({ contexts: expect.anything() }),
    );
  });

  it("retries the subtree from the fallback", async () => {
    await renderWithTheme(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );
    shouldThrow = false;

    await fireEvent.press(screen.getByRole("button"));

    expect(screen.getByText("Recovered")).toBeTruthy();
  });

  it("fails inline (not full screen) with the screen copy", async () => {
    await renderWithTheme(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(
      screen.getByText(
        "This part of the app ran into a problem. Your saved data is safe — try again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });

  it("explains a lost connection and keeps it out of Sentry", async () => {
    await renderWithTheme(
      <ErrorBoundary>
        <Offline />
      </ErrorBoundary>,
    );

    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
    expect(captureAppException).not.toHaveBeenCalled();
  });

  it("runs onReset before retrying and hands the error to a custom fallback", async () => {
    const onReset = jest.fn();
    await renderWithTheme(
      <ErrorBoundary
        onReset={onReset}
        fallback={(reset, error) => (
          <Text onPress={reset}>{`Failed: ${(error as Error).message}`}</Text>
        )}
      >
        <Flaky />
      </ErrorBoundary>,
    );
    shouldThrow = false;

    await fireEvent.press(screen.getByText("Failed: boom"));

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Recovered")).toBeTruthy();
  });

  it("uses a custom fallback when given", async () => {
    await renderWithTheme(
      <ErrorBoundary fallback={() => <Text>Custom fallback</Text>}>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Custom fallback")).toBeTruthy();
  });
});

describe("ErrorFallback", () => {
  it("has a heading and a Try again button, with no literal font sizes", async () => {
    await renderWithTheme(<ErrorFallback onReset={() => {}} />);

    expect(screen.getByText("Something went wrong").props.accessibilityRole).toBe("header");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(fs.readFileSync(path.join(__dirname, "error-boundary.tsx"), "utf8")).not.toMatch(
      /fontSize/,
    );
  });
});
