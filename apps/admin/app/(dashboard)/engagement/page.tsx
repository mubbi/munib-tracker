export const dynamic = "force-dynamic";

import { Activity } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { BarList, DonutChart, StackedColumns } from "@/components/ui/charts";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { closureReasonLabel, formatRate, RETENTION_WINDOWS } from "@/lib/engagement-stats";
import { CLOSURE_WINDOW_DAYS, COHORT_WEEKS, getEngagementOverview } from "@/lib/queries/engagement";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const CLOSURE_SERIES = [{ key: "count", label: "Accounts deleted", color: "var(--chart-5)" }];

function formatWeek(week: string): string {
  return new Date(`${week}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Module 18 — Engagement & churn. Which features people use (from what they
 * sync), whether new people come back (weekly sign-up cohorts), and why people
 * delete their account. Aggregates only; closure comments carry no user id.
 */
export default async function EngagementPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/engagement");
  const { adoption, cohorts, closures, generatedAt } = await getEngagementOverview();
  const netGrowth = closures.newPeople30d - closures.last30d;

  return (
    <PageShell
      title="Engagement & churn"
      moduleLabel="18"
      icon={<Activity className="h-5 w-5" />}
      description="Feature adoption from synced data, sign-up cohort retention, and account-closure reasons."
    >
      <p className="text-xs text-fg-subtle">
        Figures are cached for up to 10 minutes — updated{" "}
        <time dateTime={generatedAt.toISOString()} title={formatDate(generatedAt)}>
          {formatRelativeTime(generatedAt)}
        </time>
        . Weeks start on Monday (UTC).
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="People syncing data"
          value={formatNumber(adoption.syncingPeople)}
          hint={`${formatNumber(adoption.syncingActive30d)} synced in the last 30 days`}
        />
        <StatCard
          label="New people, 30 days"
          value={formatNumber(closures.newPeople30d)}
          hint="Linked accounts + verified guests"
        />
        <StatCard
          label="Accounts deleted, 30 days"
          value={formatNumber(closures.last30d)}
          hint={`${formatNumber(closures.total)} all time`}
          accent="var(--chart-5)"
        />
        <StatCard
          label="Net growth, 30 days"
          value={`${netGrowth >= 0 ? "+" : ""}${formatNumber(netGrowth)}`}
          hint="New people minus deleted accounts"
        />
      </div>

      <SectionCard
        title="Feature adoption"
        description="People with saved data per feature (from cloud sync — signed-in people only; device-only use isn't visible). Share is of everyone who syncs."
      >
        <DataTable
          rows={adoption.features}
          rowKey={(f) => f.key}
          emptyMessage="Nobody syncs data yet"
          columns={[
            { key: "feature", header: "Feature", render: (f) => f.label },
            { key: "users", header: "People", render: (f) => formatNumber(f.users) },
            { key: "share", header: "Share", render: (f) => formatRate(f.share) },
            {
              key: "active",
              header: "Active 30 d",
              render: (f) => (
                <span title="Changed data in the last 30 days">{formatNumber(f.active30d)}</span>
              ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Sign-up retention"
        description={`Weekly cohorts of new people (last ${COHORT_WEEKS} weeks): the share still using the app 1, 7 and 30 days after signing up, from their latest session refresh. "—" until every member of the week has had that long.`}
      >
        <DataTable
          rows={[...cohorts].reverse()}
          rowKey={(c) => c.week}
          emptyMessage="No sign-ups in this period"
          columns={[
            { key: "week", header: "Week of", render: (c) => formatWeek(c.week) },
            { key: "size", header: "New people", render: (c) => formatNumber(c.size) },
            ...RETENTION_WINDOWS.map((days) => ({
              key: `d${days}`,
              header: `Day ${days}`,
              render: (c: (typeof cohorts)[number]) => formatRate(c.rates[days]),
            })),
          ]}
        />
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          className="lg:col-span-2"
          title="Account deletions per week"
          description={`Last ${COHORT_WEEKS} weeks.`}
        >
          <StackedColumns
            title={`Accounts deleted per week over the last ${COHORT_WEEKS} weeks`}
            columnHeader="Week"
            series={CLOSURE_SERIES}
            columns={closures.weekly.map((w) => ({
              label: formatWeek(w.week),
              values: { count: w.count },
            }))}
            emptyMessage="No accounts deleted in this period"
          />
        </SectionCard>
        <SectionCard
          title="Why people leave"
          description={`Reasons given in the last ${CLOSURE_WINDOW_DAYS} days.`}
        >
          <DonutChart
            data={closures.byReason.map((r) => ({
              label: closureReasonLabel(r.reason),
              value: r.count,
            }))}
            centerValue={formatNumber(closures.inWindow)}
            centerLabel="deleted"
            emptyMessage="No deletions in this period"
          />
          <p className="mt-3 text-xs text-fg-subtle">
            {closures.medianAgeDays == null
              ? "No account age recorded."
              : `Median account age at deletion: ${closures.medianAgeDays.toFixed(0)} days.`}
          </p>
        </SectionCard>
      </div>

      <SectionCard
        title="What people said when leaving"
        description={`Latest optional comments from the deletion form (last ${CLOSURE_WINDOW_DAYS} days). No user id is kept with them.`}
      >
        {closures.comments.length === 0 ? (
          <BarList data={[]} emptyMessage="No comments left in this period" />
        ) : (
          <ul className="divide-y divide-line">
            {closures.comments.map((c) => (
              <li key={`${c.deletedAt.toISOString()}-${c.details.slice(0, 24)}`} className="py-3">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                  <Badge variant="muted">{closureReasonLabel(c.reason)}</Badge>
                  <time dateTime={c.deletedAt.toISOString()} title={formatDate(c.deletedAt)}>
                    {formatRelativeTime(c.deletedAt)}
                  </time>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm text-fg">{c.details}</p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </PageShell>
  );
}
