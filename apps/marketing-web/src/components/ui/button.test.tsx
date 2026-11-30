import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test-support/intl";
import { Button, buttonClass } from "./button";

describe("buttonClass", () => {
  it("defaults to a medium primary button and appends extra classes", () => {
    const cls = buttonClass(undefined, undefined, "extra");
    expect(cls).toContain("h-11");
    expect(cls).toContain("from-brand");
    expect(cls).toContain("extra");
  });

  it("applies the requested variant and size", () => {
    const cls = buttonClass("outline", "lg");
    expect(cls).toContain("h-13");
    expect(cls).toContain("border-border");
    expect(cls).not.toContain("from-brand");
  });
});

describe("Button", () => {
  it("opens external links in a new tab", () => {
    const onClick = vi.fn();
    renderWithIntl(
      <Button
        href="https://example.com/"
        variant="ghost"
        size="sm"
        aria-label="Example"
        onClick={onClick}
      >
        Visit
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Example" });
    expect(link).toHaveAttribute("href", "https://example.com/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveClass("h-9");
    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("routes internal links through the locale-aware Link", () => {
    renderWithIntl(<Button href="/download">Download</Button>);
    const link = screen.getByRole("link", { name: "Download" });
    expect(link).toHaveAttribute("href", "/en/download");
    expect(link).not.toHaveAttribute("target");
  });
});
