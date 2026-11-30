import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test-support/intl";
import { DateStamp, formatIsoDate } from "./primitives";

describe("formatIsoDate", () => {
  it("reads day-month-year in English", () => {
    expect(formatIsoDate("2026-11-23", "en")).toBe("23 November 2026");
  });

  it("uses the locale's own date format for other locales", () => {
    const expected = new Date("2026-11-23T00:00:00Z").toLocaleDateString("ar", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    expect(formatIsoDate("2026-11-23", "ar")).toBe(expected);
    expect(formatIsoDate("2026-11-23", "ar")).not.toBe("23 November 2026");
  });
});

describe("DateStamp", () => {
  it("renders a bare <time> without a label", () => {
    const { container } = renderWithIntl(<DateStamp iso="2026-11-23" />);
    const time = container.querySelector("time");
    expect(time).toHaveAttribute("dateTime", "2026-11-23");
    expect(time?.textContent).toBe("23 November 2026");
    expect(container.firstElementChild?.tagName).toBe("TIME");
  });

  it("wraps the date in its label", () => {
    const { container } = renderWithIntl(<DateStamp iso="2026-11-23" label="updated" />);
    expect(container.textContent).toMatch(/23 November 2026/);
    expect(container.textContent).not.toBe("23 November 2026");
    expect(container.querySelector("time")).toHaveAttribute("dateTime", "2026-11-23");
  });
});
