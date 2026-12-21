import { AdminLink } from "@/components/ui/admin-link";
import { BarList } from "@/components/ui/charts";
import { DataTable, SectionCard, StatCard } from "@/components/ui/shell";
import { humanizeEnum } from "@/lib/display";
import type { ReportHotspot, ReportInsights } from "@/lib/queries/reports";
import {
  breakdownBars,
  formatContentKey,
  HOTSPOT_MIN_OPEN,
  REPORT_CONTENT_PARAM,
  REPORT_FLOW_WEEKS,
} from "@/lib/report-insights";
import { hrefWithParams, reportContentLabel } from "@/lib/support-inbox";
import { formatDate, formatDurationShort, formatNumber, formatRelativeTime } from "@/lib/utils";
import { BulkTriageForm } from "./reports-bulk-triage";

function formatWeek(week: string): string {
  return new Date(`${week}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Collapsible insights for `/reports`: what gets reported (kind / language /
 * issue), how fast completed reports are resolved, and the weekly flow.
 */
export function ReportsInsights({
  insights,
  filtered,
}: {
  insights: ReportInsights;
  /** Any filter active — the copy says the numbers follow it. */
  filtered: boolean;
}) {
  const { resolution, flow } = insights;
  const opened = flow.reduce((sum, w) => sum + w.opened, 0);
  const resolved = flow.reduce((sum, w) => sum + w.resolved, 0);
  return (
    <details className="glass-card group overflow-hidden">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-fg sm:px-6">
        Insights
        <span className="ml-2 font-normal text-fg-subtle">
          {filtered ? "for the current filters" : "across all reports"} — what gets reported and how
          fast it is resolved
        </span>
      </summary>
      <div className="space-y-4 border-t border-line px-4 py-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Median time to resolve"
            value={formatDurationShort(resolution.medianSeconds)}
            hint={`Completed reports: created → first resolved (${formatNumber(resolution.completed)})`}
          />
          <StatCard
            label="90th percentile"
            value={formatDurationShort(resolution.p90Seconds)}
            hint="9 in 10 completed reports were resolved within this"
          />
          <StatCard
            label={`Opened, last ${REPORT_FLOW_WEEKS} weeks`}
            value={formatNumber(opened)}
            trend={flow.map((w) => w.opened)}
            accent="var(--chart-4)"
          />
          <StatCard
            label={`Resolved, last ${REPORT_FLOW_WEEKS} weeks`}
            value={formatNumber(resolved)}
            hint="Completed, cancelled or marked spam"
            trend={flow.map((w) => w.resolved)}
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard title="Content kind" description="Which part of the app.">
            <BarList data={breakdownBars(insights.kinds, humanizeEnum)} emptyMessage="No reports" />
          </SectionCard>
          <SectionCard title="Language" description="App language when reported.">
            <BarList data={breakdownBars(insights.locales, (l) => l)} emptyMessage="No reports" />
          </SectionCard>
          <SectionCard title="Issue" description="What the reporter said is wrong.">
            <BarList
              data={breakdownBars(insights.issues, humanizeEnum)}
              emptyMessage="No reports"
            />
          </SectionCard>
        </div>
        <SectionCard
          title="Opened vs resolved per week"
          description="Weeks start on Monday (UTC). Ignores the status and date filters."
        >
          <DataTable
            rows={[...flow].reverse()}
            rowKey={(w) => w.week}
            columns={[
              { key: "week", header: "Week of", render: (w) => formatWeek(w.week) },
              { key: "opened", header: "Opened", render: (w) => formatNumber(w.opened) },
              { key: "resolved", header: "Resolved", render: (w) => formatNumber(w.resolved) },
              {
                key: "net",
                header: "Backlog change",
                render: (w) => {
                  const net = w.opened - w.resolved;
                  return net > 0 ? `+${formatNumber(net)}` : formatNumber(net);
                },
              },
            ]}
          />
        </SectionCard>
      </div>
    </details>
  );
}

/**
 * Content with several open reports — usually one mistake many people noticed.
 * Each row links to the filtered list and (for moderators) offers bulk triage.
 */
export function ReportsHotspots({
  hotspots,
  keep,
  bulkAction,
}: {
  hotspots: ReportHotspot[];
  /** The page's other filters, kept on the drill-down links. */
  keep: Record<string, string | undefined>;
  /** Present only for roles that can moderate reports. */
  bulkAction?: (formData: FormData) => Promise<void>;
}) {
  if (hotspots.length === 0) return null;
  return (
    <SectionCard
      title="Hotspots"
      description={`Content with ${HOTSPOT_MIN_OPEN}+ open reports — often one mistake many people noticed.`}
    >
      <ul className="divide-y divide-line">
        {hotspots.map((h) => {
          const key = formatContentKey(h.kind, h.contentId);
          const label = reportContentLabel(h.kind, h.title);
          return (
            <li key={key} className="py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <AdminLink
                    href={hrefWithParams("/reports", {
                      ...keep,
                      status: "open",
                      [REPORT_CONTENT_PARAM]: key,
                    })}
                    className="text-sm font-medium"
                  >
                    {label}
                  </AdminLink>
                  <span className="ml-2 font-mono text-xs text-fg-faint">{h.contentId}</span>
                </div>
                <span className="text-xs text-fg-subtle">
                  <strong className="text-fg">{formatNumber(h.openCount)}</strong> open · newest{" "}
                  <time title={formatDate(h.newestAt)}>{formatRelativeTime(h.newestAt)}</time>
                </span>
              </div>
              {bulkAction ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-brand-600 dark:text-brand-300">
                    Update all {formatNumber(h.openCount)} at once…
                  </summary>
                  <div className="mt-2">
                    <BulkTriageForm
                      action={bulkAction}
                      contentKey={key}
                      contentLabel={label}
                      openCount={h.openCount}
                    />
                  </div>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}
