import type { AdminRole } from "@munib-tracker/db/schema";
import { canAccessModule, NAV_ITEMS } from "./permissions";

/**
 * `href` when `role` can open `module` (a NAV_ITEMS path), else undefined — so
 * drill-down links never bounce an admin back to the dashboard.
 */
export function hrefIfAllowed(
  role: AdminRole,
  module: string,
  href: string = module,
): string | undefined {
  const item = NAV_ITEMS.find((n) => n.href === module);
  return item && canAccessModule(role, item) ? href : undefined;
}
