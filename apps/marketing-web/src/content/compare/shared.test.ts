import { afterEach, describe, expect, it, vi } from "vitest";
import type { InventoryGroup } from "@/content/munib-features";

/** Re-imports `compare/shared.ts` with the real inventory, optionally reshaped. */
async function loadShared(reshape?: (groups: readonly InventoryGroup[]) => InventoryGroup[]) {
  vi.resetModules();
  vi.doMock("@/content/munib-features", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/content/munib-features")>();
    return {
      ...actual,
      MUNIB_FEATURE_INVENTORY: reshape
        ? reshape(actual.MUNIB_FEATURE_INVENTORY)
        : actual.MUNIB_FEATURE_INVENTORY,
    };
  });
  return import("./shared");
}

afterEach(() => {
  vi.doUnmock("@/content/munib-features");
});

describe("comparison cell helpers", () => {
  it("adds a note only when one is given", async () => {
    const { cell } = await loadShared();
    expect(cell.yes()).toEqual({ status: "yes" });
    expect(cell.yes("n")).toEqual({ status: "yes", note: "n" });
    expect(cell.no()).toEqual({ status: "no" });
    expect(cell.no("n")).toEqual({ status: "no", note: "n" });
    expect(cell.partial()).toEqual({ status: "partial" });
    expect(cell.partial("n")).toEqual({ status: "partial", note: "n" });
    expect(cell.unverified()).toEqual({ status: "unverified" });
    expect(cell.unverified("n")).toEqual({ status: "unverified", note: "n" });
    expect(cell.planned()).toEqual({ status: "planned" });
    expect(cell.planned("n")).toEqual({ status: "planned", note: "n" });
    expect(cell.text("t")).toEqual({ text: "t" });
  });
});

describe("MUNIB_NF", () => {
  it("shows shipped features as available, or partial when shipped in a limited form", async () => {
    const { MUNIB_NF } = await loadShared((groups) =>
      groups.map((g) => ({
        ...g,
        items: g.items.map((i) => (i.nf ? { ...i, status: "shipped" as const } : i)),
      })),
    );
    expect(MUNIB_NF.rawatib).toEqual({ status: "yes", note: "Sunnah Rawatib tracker" });
    expect(MUNIB_NF.pronunciation).toMatchObject({ status: "partial" });
    expect(MUNIB_NF.tajweedCoaching).toMatchObject({ status: "partial" });
  });

  it('renders a roadmap item as "Coming soon", never as available', async () => {
    const { MUNIB_NF } = await loadShared((groups) =>
      groups.map((g) => ({
        ...g,
        items: g.items.map((i) =>
          i.nf === "NF-3.1" || i.nf === "NF-3.24" ? { ...i, status: "planned" as const } : i,
        ),
      })),
    );
    expect(MUNIB_NF.rawatib).toEqual({ status: "planned", note: "Sunnah Rawatib tracker" });
    expect(MUNIB_NF.pronunciation).toMatchObject({ status: "planned" });
  });

  it("refuses a roadmap id missing from the inventory", async () => {
    await expect(
      loadShared((groups) =>
        groups.map((g) => ({ ...g, items: g.items.filter((i) => i.nf !== "NF-3.11") })),
      ),
    ).rejects.toThrow("Unknown roadmap id NF-3.11");
  });
});
