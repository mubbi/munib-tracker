import { describe, expect, it } from "vitest";
import { MUNIB_FEATURE_INVENTORY, PLANNED_FEATURES, soon } from "@/content/munib-features";

describe("soon (roadmap inventory items)", () => {
  it("marks an NF item as planned, keeping its id, detail and page link", () => {
    expect(soon("NF-3.99", "Future thing", "What it will do", "/features/salah-tracker")).toEqual({
      name: "Future thing",
      detail: "What it will do",
      status: "planned",
      nf: "NF-3.99",
      href: "/features/salah-tracker",
    });
  });

  it("leaves out the link when there is no feature page", () => {
    const item = soon("NF-3.98", "Unlinked", "No page yet");
    expect(item).toEqual({
      name: "Unlinked",
      detail: "No page yet",
      status: "planned",
      nf: "NF-3.98",
    });
    expect("href" in item).toBe(false);
  });

  it("lists exactly the inventory's planned items as PLANNED_FEATURES", () => {
    const planned = MUNIB_FEATURE_INVENTORY.flatMap((g) => g.items).filter(
      (i) => i.status === "planned",
    );
    expect(PLANNED_FEATURES).toEqual(planned);
  });
});
