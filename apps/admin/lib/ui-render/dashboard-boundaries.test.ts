// @vitest-environment jsdom
/**
 * Render tests for the `(dashboard)` segment's loading + error boundaries. They
 * live under lib/ because the admin Vitest config only collects `lib/**` tests.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashboardError from "@/app/(dashboard)/error";
import DashboardLoading from "@/app/(dashboard)/loading";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("(dashboard)/loading", () => {
  it("announces a busy status region to assistive tech", () => {
    render(createElement(DashboardLoading));
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain("Loading…");
  });
});

describe("(dashboard)/error", () => {
  function renderError(error: Error & { digest?: string }, reset = vi.fn()) {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(createElement(DashboardError, { error, reset }));
    return { reset, consoleError };
  }

  it("shows a generic message — never the error's own text — plus the digest reference", () => {
    const { consoleError } = renderError(
      Object.assign(new Error("password authentication failed for user admin"), {
        digest: "1234567890",
      }),
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("This page couldn't load");
    expect(alert.textContent).toContain("Error reference: 1234567890");
    expect(document.body.textContent).not.toContain("password authentication failed");
    expect(consoleError).toHaveBeenCalledWith("Admin page error:", expect.any(Error));
  });

  it("omits the reference line when the error has no digest", () => {
    renderError(new Error("x"));
    expect(screen.getByRole("alert").textContent).not.toContain("Error reference");
  });

  it("retries through reset() and links back to the dashboard", () => {
    const { reset } = renderError(new Error("x"));
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /go to dashboard/i }).getAttribute("href")).toBe(
      "/dashboard",
    );
  });
});
