import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InventoryGroup } from "@/content/munib-features";
import { getFeatureInventory } from "@/content/munib-features";
import { renderWithIntl } from "@/test-support/intl";
import { FeatureInventory } from "./feature-inventory";

vi.mock("@/content/munib-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/munib-features")>();
  return { ...actual, getFeatureInventory: vi.fn(actual.getFeatureInventory) };
});

const GROUP: InventoryGroup = {
  id: "test",
  title: "Test group",
  items: [
    { name: "Linked feature", status: "shipped", href: "/features/qibla", detail: "With detail" },
    { name: "Plain feature", status: "shipped" },
    { name: "Roadmap feature", status: "planned", nf: "NF-9.9" },
  ],
};

afterEach(() => vi.mocked(getFeatureInventory).mockReset());

describe("FeatureInventory", () => {
  it("links shipped items to their page and shows details", () => {
    vi.mocked(getFeatureInventory).mockReturnValue([GROUP]);
    renderWithIntl(<FeatureInventory />);
    expect(screen.getByRole("heading", { level: 3, name: "Test group" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Linked feature" })).toHaveAttribute(
      "href",
      "/en/features/qibla",
    );
    expect(screen.getByText("With detail")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Plain feature" })).toBeNull();
    expect(screen.getByText("Plain feature")).toBeInTheDocument();
  });

  it("marks roadmap items Coming soon with a clock, never a check", () => {
    vi.mocked(getFeatureInventory).mockReturnValue([GROUP]);
    renderWithIntl(<FeatureInventory />);
    const items = screen.getAllByRole("listitem");
    const planned = items[2] as HTMLElement;
    expect(within(planned).getByText("Coming soon")).toBeInTheDocument();
    expect(planned.querySelector("svg")).toHaveClass("lucide-clock");
    for (const shipped of items.slice(0, 2)) {
      expect(within(shipped).queryByText("Coming soon")).toBeNull();
      expect(shipped.querySelector("svg")).toHaveClass("lucide-check");
    }
  });
});
