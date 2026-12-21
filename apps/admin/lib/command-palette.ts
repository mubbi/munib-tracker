import type { AdminRole } from "@munib-tracker/db/schema";
import { FEEDBACK_ATTENTION_HREF } from "./feedback-triage";
import { canSendBroadcasts, canViewUserData, visibleNavItems } from "./permissions";

/**
 * ⌘K command palette data. Imported by a client component, so it must not pull
 * runtime DB code in (`permissions.ts` only has type imports from the schema).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Module searches the palette may hand a free-text query to. */
export type PaletteSearchScopes = { users: boolean; reports: boolean };

export function paletteSearchScopesFor(role: AdminRole): PaletteSearchScopes {
  return {
    users: canViewUserData(role),
    reports: visibleNavItems(role).some((item) => item.href === "/reports"),
  };
}

export type PaletteCommand = {
  id: string;
  label: string;
  href: string;
  /** Sidebar module whose icon the command shows. */
  module: string;
  group: "Go to" | "Quick actions" | "Search";
  /** Extra words that should match (not shown). */
  keywords?: string;
};

/** Everything the role can jump to without typing a search term. */
export function paletteCommandsFor(role: AdminRole): PaletteCommand[] {
  const nav = visibleNavItems(role);
  const visible = new Set(nav.map((item) => item.href));
  const commands: PaletteCommand[] = nav.map((item) => ({
    id: `nav:${item.href}`,
    label: item.label,
    href: item.href,
    module: item.href,
    group: "Go to",
  }));

  const actions: (PaletteCommand | false)[] = [
    canSendBroadcasts(role) && {
      id: "action:new-broadcast",
      label: "New broadcast",
      href: "/notifications/new",
      module: "/notifications",
      group: "Quick actions",
      keywords: "push notification announce send compose",
    },
    visible.has("/reports") && {
      id: "action:open-reports",
      label: "Open content reports",
      href: "/reports?status=open",
      module: "/reports",
      group: "Quick actions",
      keywords: "pending review moderation queue",
    },
    visible.has("/contact-messages") && {
      id: "action:new-messages",
      label: "New contact messages",
      href: "/contact-messages?status=new",
      module: "/contact-messages",
      group: "Quick actions",
      keywords: "inbox support email unread",
    },
    visible.has("/feedback") && {
      id: "action:low-star-feedback",
      label: "New low-star feedback (1–2★)",
      href: FEEDBACK_ATTENTION_HREF,
      module: "/feedback",
      group: "Quick actions",
      keywords: "rating complaint unhappy triage review",
    },
    canViewUserData(role) && {
      id: "action:unverified-guests",
      label: "Unverified guests (crawlers / single visits)",
      href: "/users?accountType=guest&guestQuality=unverified",
      module: "/users",
      group: "Quick actions",
      keywords: "bots crawler spam guest quality",
    },
    canViewUserData(role) && {
      id: "action:linked-users",
      label: "Linked accounts",
      href: "/users?accountType=user",
      module: "/users",
      group: "Quick actions",
      keywords: "signed in google apple facebook",
    },
  ];
  for (const action of actions) if (action) commands.push(action);
  return commands;
}

function matches(command: PaletteCommand, words: string[]): boolean {
  const haystack = `${command.label} ${command.href} ${command.keywords ?? ""}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/**
 * Palette results for `query`: matching commands, then search shortcuts that
 * hand the raw query to a module's own search (Users, Reports). A pasted UUID
 * opens the user / report directly. Only modules the role can open appear.
 */
export function paletteResults(
  query: string,
  commands: PaletteCommand[],
  scopes: PaletteSearchScopes,
): PaletteCommand[] {
  const term = query.trim();
  if (!term) return commands;
  const words = term.toLowerCase().split(/\s+/);
  const results = commands.filter((command) => matches(command, words));

  const isId = UUID_RE.test(term);
  const encoded = encodeURIComponent(term);
  const search: PaletteCommand[] = [];
  if (scopes.users) {
    if (isId) {
      search.push({
        id: "search:user-id",
        label: `Open user ${term}`,
        href: `/users/${term.toLowerCase()}`,
        module: "/users",
        group: "Search",
      });
    }
    search.push({
      id: "search:users",
      label: `Search users for “${term}”`,
      href: `/users?q=${encoded}`,
      module: "/users",
      group: "Search",
    });
  }
  if (scopes.reports) {
    if (isId) {
      search.push({
        id: "search:report-id",
        label: `Open content report ${term}`,
        href: `/reports/${term.toLowerCase()}`,
        module: "/reports",
        group: "Search",
      });
    }
    search.push({
      id: "search:reports",
      label: `Search content reports for “${term}”`,
      href: `/reports?q=${encoded}`,
      module: "/reports",
      group: "Search",
    });
  }
  return [...results, ...search];
}
