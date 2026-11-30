import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getComparison } from "@/content/compare";
import { cell } from "@/content/compare/shared";
import type { ComparePage } from "@/content/types";
import { renderWithIntl } from "@/test-support/intl";
import { ComparisonTable } from "./comparison-table";

/** A real comparison page reduced to one row, with `kind` and cells overridden. */
function page(
  kind: ComparePage["kind"],
  cells: ComparePage["table"][number]["rows"][number]["cells"],
) {
  const base = getComparison("munib-tracker-vs-muslim-pro", "en");
  if (!base) throw new Error("missing comparison");
  return {
    ...base,
    kind,
    apps: [
      { id: "munib", name: "Munib Tracker" },
      { id: "other", name: "Other App" },
    ],
    table: [{ group: "Basics", rows: [{ feature: "Qibla", cells }] }],
  } satisfies ComparePage;
}

describe("ComparisonTable", () => {
  it("shows a dash for an app with no cell in a row", () => {
    renderWithIntl(<ComparisonTable page={page("versus", { munib: cell.yes() })} />);
    // Once in the wide table and once in the small-screen card.
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getAllByText("Available").length).toBeGreaterThan(0);
  });

  it("sizes a two-app comparison narrower than a roundup", () => {
    const { container } = renderWithIntl(
      <ComparisonTable page={page("versus", { munib: cell.yes(), other: cell.no() })} />,
    );
    const tables = container.querySelectorAll("table");
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) expect(table).toHaveClass("min-w-[40rem]");
  });

  it("gives roundups the wider minimum width", () => {
    const { container } = renderWithIntl(
      <ComparisonTable page={page("roundup", { munib: cell.yes(), other: cell.text("Paid") })} />,
    );
    for (const table of container.querySelectorAll("table")) {
      expect(table).toHaveClass("min-w-[64rem]");
    }
    expect(screen.getAllByText("Paid").length).toBeGreaterThan(0);
  });
});
