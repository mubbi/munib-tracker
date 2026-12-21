/**
 * Sidebar sections (`components/layout/nav-groups.ts`). Lives under lib/ because
 * the admin Vitest config only collects `lib/**` tests.
 */
import { ADMIN_ROLES } from "@munib-tracker/db/schema";
import { describe, expect, it } from "vitest";
import { groupNavItems, NAV_GROUPS } from "@/components/layout/nav-groups";
import { NAV_ICONS } from "@/components/layout/nav-icons";
import { NAV_ITEMS, visibleNavItems } from "@/lib/permissions";

describe("NAV_GROUPS", () => {
  it("puts every module in exactly one section (no catch-all 'Other')", () => {
    const grouped = NAV_GROUPS.flatMap((group) => group.hrefs);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(NAV_ITEMS.map((item) => item.href).sort());
  });

  it("gives every module an icon", () => {
    expect(NAV_ITEMS.filter((item) => !NAV_ICONS[item.href]).map((item) => item.href)).toEqual([]);
  });
});

describe("groupNavItems", () => {
  it.each(ADMIN_ROLES)("shows %s exactly its visible modules, in non-empty sections", (role) => {
    const visible = visibleNavItems(role);
    const groups = groupNavItems(visible);
    expect(groups.every((group) => group.items.length > 0)).toBe(true);
    expect(groups.map((group) => group.label)).not.toContain("Other");
    expect(groups.flatMap((group) => group.items.map((item) => item.href)).sort()).toEqual(
      visible.map((item) => item.href).sort(),
    );
  });

  it("drops sections the role can't see", () => {
    const labels = groupNavItems(visibleNavItems("analytics")).map((group) => group.label);
    expect(labels).toContain("Analytics");
    expect(labels).not.toContain("Platform & ops");
  });

  it("keeps modules missing from every section in a trailing 'Other'", () => {
    const stray = { href: "/new-module", label: "New", module: "99" };
    const groups = groupNavItems([...visibleNavItems("super_admin"), stray]);
    expect(groups.at(-1)).toEqual({ label: "Other", items: [stray] });
  });
});
