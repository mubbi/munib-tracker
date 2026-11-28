import { act, fireEvent, screen } from "@testing-library/react-native";
import { Suspense } from "react";
import { Text } from "react-native";

import { ErrorBoundary } from "@/components/error-boundary";
import { resetFailedLazyComponents, retryableLazy } from "@/lib/retryable-lazy";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest.mock("@/features/reviews/lib/reviewEngagementBridge", () => ({
  recordReviewErrorMarker: jest.fn(),
}));

function Loaded({ label }: { label: string }) {
  return <Text>{label}</Text>;
}

function chunkError(): Error {
  return Object.assign(new Error("Loading module /_expo/chunk.js failed."), {
    name: "AsyncRequireError",
  });
}

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("retryableLazy", () => {
  it("renders the loaded component with its props", async () => {
    const Lazy = retryableLazy(() => Promise.resolve({ default: Loaded }));
    await renderWithTheme(
      <Suspense fallback={null}>
        <Lazy label="Hello" />
      </Suspense>,
    );
    expect(await screen.findByText("Hello")).toBeTruthy();
  });

  it("shows an inline needs-internet card when the chunk fails, and re-fetches on Try again", async () => {
    const factory = jest
      .fn<Promise<{ default: typeof Loaded }>, []>()
      .mockRejectedValueOnce(chunkError())
      .mockResolvedValue({ default: Loaded });
    const Lazy = retryableLazy(factory);

    await renderWithTheme(
      <ErrorBoundary>
        <Suspense fallback={null}>
          <Lazy label="Cards" />
        </Suspense>
      </ErrorBoundary>,
    );

    expect(
      await screen.findByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
    // No retry loop while the failure is on screen.
    expect(factory).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Cards")).toBeTruthy();
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("leaves loaded components alone on reset", async () => {
    const factory = jest.fn(() => Promise.resolve({ default: Loaded }));
    const Lazy = retryableLazy(factory);
    await renderWithTheme(
      <Suspense fallback={null}>
        <Lazy label="Stable" />
      </Suspense>,
    );
    await screen.findByText("Stable");
    await act(async () => resetFailedLazyComponents());
    expect(factory).toHaveBeenCalledTimes(1);
  });
});
