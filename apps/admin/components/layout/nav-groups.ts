import type { NavItem } from "@/lib/permissions";

/**
 * Sidebar sections, in display order. Every `NAV_ITEMS` module belongs to one
 * (enforced by `lib/ui-render/nav-groups.test.ts`); anything unlisted would fall
 * into a trailing "Other" section.
 *
 * Kept out of `sidebar.tsx` (a `"use client"` module) so tests and server code
 * can import the plain values.
 */
export const NAV_GROUPS: { label: string; hrefs: string[] }[] = [
  { label: "Overview", hrefs: ["/dashboard"] },
  {
    label: "Users & content",
    hrefs: [
      "/users",
      "/reports",
      "/feedback",
      "/contact-messages",
      "/oss-failures",
      "/media",
      "/playbooks",
    ],
  },
  {
    label: "Product",
    hrefs: ["/versions", "/notifications", "/delivery", "/sync", "/remote-config"],
  },
  {
    label: "Analytics",
    hrefs: ["/quran-practice", "/engagement", "/settings-mix", "/circles"],
  },
  { label: "Platform & ops", hrefs: ["/auth-abuse", "/platform", "/administration"] },
];

export type NavGroup = { label: string; items: NavItem[] };

/** The role's visible modules split into the sidebar sections (empty sections dropped). */
export function groupNavItems(items: NavItem[]): NavGroup[] {
  const byHref = new Map(items.map((item) => [item.href, item]));
  const used = new Set<string>();
  const groups: NavGroup[] = [];

  for (const group of NAV_GROUPS) {
    const matched = group.hrefs
      .map((href) => byHref.get(href))
      .filter((item): item is NavItem => Boolean(item));
    if (matched.length === 0) continue;
    for (const item of matched) used.add(item.href);
    groups.push({ label: group.label, items: matched });
  }

  const remaining = items.filter((item) => !used.has(item.href));
  if (remaining.length > 0) groups.push({ label: "Other", items: remaining });

  return groups;
}
