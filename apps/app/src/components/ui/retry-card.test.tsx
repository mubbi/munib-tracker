import { fireEvent, screen } from "@testing-library/react-native";

import { RetryCard } from "@/components/ui/retry-card";
import { renderWithTheme } from "@/test-support/render";

describe("RetryCard", () => {
  it("announces the failure and retries on press", async () => {
    const onRetry = jest.fn();
    await renderWithTheme(
      <RetryCard message="You're offline." retryLabel="Try again" onRetry={onRetry} />,
    );

    const message = screen.getByText("You're offline.");
    expect(message.props.accessibilityLiveRegion).toBe("polite");
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("defaults its copy and marks an offline failure", async () => {
    const onRetry = jest.fn();
    await renderWithTheme(<RetryCard onRetry={onRetry} offline showingSavedCopy />);

    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again.").props
        .accessibilityLiveRegion,
    ).toBe("polite");
    expect(screen.getByText("Showing saved copy")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("uses a generic load-failure line by default", async () => {
    await renderWithTheme(<RetryCard onRetry={jest.fn()} />);

    expect(screen.getByText("Couldn't load this. Try again.")).toBeTruthy();
    expect(screen.queryByText("Showing saved copy")).toBeNull();
  });

  it("matches the copy to the failure it is given", async () => {
    const { rerender } = await renderWithTheme(
      <RetryCard onRetry={jest.fn()} error={new TypeError("Network request failed")} />,
    );
    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();

    const serverError = Object.assign(new Error("HTTP 502"), { name: "ApiError", status: 502 });
    await rerender(<RetryCard onRetry={jest.fn()} error={serverError} />);
    expect(
      screen.getByText(
        "Something went wrong on the Munib Tracker server. Please try again in a moment.",
      ),
    ).toBeTruthy();

    await rerender(<RetryCard onRetry={jest.fn()} error={new Error("bug")} message="Custom." />);
    expect(screen.getByText("Custom.")).toBeTruthy();
  });
});
