import "server-only";
import type { AdminRole } from "@munib-tracker/db/schema";
import { contactMessagesTable, contentReportsTable } from "@munib-tracker/db/schema";
import { count, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "../db";
import { FEEDBACK_ATTENTION_HREF } from "../feedback-triage";
import { canAccessModule, NAV_ITEMS } from "../permissions";
import { remoteConfigAttentionCount } from "../remote-config-admin";
import { getDeliveryAttention } from "./delivery";
import { countFeedbackNeedingAttention } from "./feedback";
import { getRemoteConfigState } from "./remote-config";
import { OPEN_REPORT_STATUSES, OPEN_REPORTS_FILTER } from "./reports";

/** A queue that needs a person: shown as a sidebar badge and on the dashboard. */
export type AttentionItem = {
  /** Sidebar module the badge belongs to. */
  module: string;
  /** Drill-down link, pre-filtered to the items that need action. */
  href: string;
  label: string;
  count: number;
};

type AttentionSource = Omit<AttentionItem, "count"> & { load: () => Promise<number> };

const SOURCES: AttentionSource[] = [
  {
    module: "/reports",
    href: `/reports?status=${OPEN_REPORTS_FILTER}`,
    label: "Open content reports",
    load: async () => {
      const [row] = await getDb()
        .select({ count: count() })
        .from(contentReportsTable)
        .where(inArray(contentReportsTable.status, [...OPEN_REPORT_STATUSES]));
      return Number(row?.count ?? 0);
    },
  },
  {
    module: "/contact-messages",
    href: "/contact-messages?status=new",
    label: "New contact messages",
    load: async () => {
      const [row] = await getDb()
        .select({ count: count() })
        .from(contactMessagesTable)
        .where(eq(contactMessagesTable.status, "new"));
      return Number(row?.count ?? 0);
    },
  },
  {
    module: "/feedback",
    href: FEEDBACK_ATTENTION_HREF,
    label: "New 1–2★ feedback (last 30 days)",
    load: () => countFeedbackNeedingAttention(),
  },
  {
    module: "/delivery",
    href: "/delivery",
    label: "Overdue or stuck push jobs",
    load: () => getDeliveryAttention(),
  },
  {
    // Not a queue: a reminder that a kill switch or critical banner is live.
    module: "/remote-config",
    href: "/remote-config",
    label: "Kill switches off or critical banner live",
    load: async () => remoteConfigAttentionCount(await getRemoteConfigState()),
  },
];

/** Sources for the modules this role can open — never count what the admin cannot see. */
export function attentionSourcesFor(role: AdminRole): AttentionSource[] {
  const visible = new Set(
    NAV_ITEMS.filter((item) => canAccessModule(role, item)).map((item) => item.href),
  );
  return SOURCES.filter((source) => visible.has(source.module));
}

/**
 * Open work per module for the signed-in admin. A failing count is dropped
 * rather than failing the page: badges are a convenience, not a gate.
 */
async function loadAttentionItems(role: AdminRole): Promise<AttentionItem[]> {
  const sources = attentionSourcesFor(role);
  const results = await Promise.allSettled(sources.map((source) => source.load()));
  return sources.flatMap(({ load: _load, ...item }, i) => {
    const result = results[i];
    return result?.status === "fulfilled" ? [{ ...item, count: result.value }] : [];
  });
}

/**
 * Per-request memo: the dashboard layout (sidebar badges) and the dashboard page
 * both ask for the same counts in one render — run the queries once.
 */
export const getAttentionItems = cache(loadAttentionItems);
