export const dynamic = "force-dynamic";

import { RadioTower } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { BarList, StackedColumns } from "@/components/ui/charts";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { shortDayLabel } from "@/lib/auth-abuse";
import { platformLabel } from "@/lib/dashboard-format";
import {
  failureRate,
  OVERDUE_AFTER_MS,
  PIPELINE_HEALTH_LABELS,
  pipelineHealth,
  pipelineHealthVariant,
  STUCK_AFTER_MS,
} from "@/lib/delivery-health";
import { humanizeEnum } from "@/lib/display";
import { formatRate } from "@/lib/engagement-stats";
import {
  type Breakdown,
  getDeliveryOverview,
  OUTCOME_DAYS,
  type PipelineStats,
} from "@/lib/queries/delivery";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const OUTCOME_SERIES = [
  { key: "delivered", label: "Delivered", color: "var(--chart-1)" },
  { key: "failed", label: "Failed", color: "var(--chart-5)" },
];

function PipelineSection({
  title,
  description,
  stats,
}: {
  title: string;
  description: string;
  stats: PipelineStats;
}) {
  const health = pipelineHealth(stats);
  const rate = failureRate(stats);
  return (
    <SectionCard
      title={title}
      description={description}
      action={
        <Badge variant={pipelineHealthVariant(health)} dot>
          {PIPELINE_HEALTH_LABELS[health]}
        </Badge>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Pending"
            value={formatNumber(stats.pending)}
            hint={
              stats.overdue > 0
                ? `${formatNumber(stats.overdue)} overdue · oldest ${formatRelativeTime(stats.oldestOverdueAt)}`
                : "None overdue"
            }
          />
          <StatCard
            label="Delivered, 24 h"
            value={formatNumber(stats.delivered24h)}
            hint={
              stats.avgAttempts == null
                ? "No deliveries"
                : `${stats.avgAttempts.toFixed(2)} attempts on average`
            }
          />
          <StatCard
            label="Failed, 24 h"
            value={formatNumber(stats.failed24h)}
            hint={`Failure rate ${formatRate(rate)} · ${formatNumber(stats.cancelled24h)} cancelled`}
            accent="var(--chart-5)"
          />
          <StatCard
            label="Stuck processing"
            value={formatNumber(stats.stuck)}
            hint={`Claimed but untouched for ${STUCK_AFTER_MS / 60_000}+ min`}
          />
        </div>
        <StackedColumns
          title={`${title}: delivered and failed jobs per day, last ${OUTCOME_DAYS} days`}
          series={OUTCOME_SERIES}
          columns={stats.daily.map((d) => ({
            label: shortDayLabel(d.day),
            values: { delivered: d.delivered, failed: d.failed },
          }))}
          emptyMessage={`No finished jobs in the last ${OUTCOME_DAYS} days`}
          height={120}
        />
        <div>
          <h3 className="mb-2 text-sm font-semibold text-fg">Top errors, last 7 days</h3>
          <DataTable
            rows={stats.topErrors}
            rowKey={(r) => r.error}
            emptyMessage="No job errors in the last 7 days"
            columns={[
              {
                key: "error",
                header: "Error (ids and numbers folded to #)",
                render: (r) => <code className="break-all text-xs">{r.error || "—"}</code>,
              },
              { key: "count", header: "Jobs", render: (r) => formatNumber(r.count) },
              {
                key: "last",
                header: "Last seen",
                render: (r) => (
                  <span title={formatDate(r.lastSeenAt)}>{formatRelativeTime(r.lastSeenAt)}</span>
                ),
              },
            ]}
          />
        </div>
      </div>
    </SectionCard>
  );
}

function statusBars(rows: Breakdown[], labelFor: (label: string) => string) {
  return rows.map((r) => ({
    label: `${labelFor(r.label)} · ${humanizeEnum(r.status)}`,
    value: r.count,
  }));
}

/**
 * Module 17 — Push delivery. Queue health for the API's scheduled pushes:
 * ActivityKit Live Activity updates and surface pushes (Android Live Updates
 * via Expo, PWA Web Push). See docs/LIVE_ACTIVITY_PUSH.md and docs/WEB_PUSH.md.
 */
export default async function DeliveryPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/delivery");
  const o = await getDeliveryOverview();
  const overdue = o.liveActivity.overdue + o.surface.overdue;
  const stuck = o.liveActivity.stuck + o.surface.stuck;

  return (
    <PageShell
      title="Push delivery"
      moduleLabel="17"
      icon={<RadioTower className="h-5 w-5" />}
      description="Scheduled Salah pushes: Live Activity updates (iOS) and surface pushes (Android Live Updates, Web Push). Queue backlog, failures and registered devices."
    >
      <p className="text-xs text-fg-subtle">
        Cached for up to a minute — updated{" "}
        <time dateTime={o.generatedAt.toISOString()} title={formatDate(o.generatedAt)}>
          {formatRelativeTime(o.generatedAt)}
        </time>
        . A pending job is overdue {OVERDUE_AFTER_MS / 60_000} minutes after its scheduled time.
      </p>

      {overdue > 0 || stuck > 0 ? (
        <Alert variant="warning" title="Delivery is falling behind">
          {formatNumber(overdue)} overdue and {formatNumber(stuck)} stuck job
          {overdue + stuck === 1 ? "" : "s"}. Check the surface-push and live-activity cron (or
          QStash) on the API project, then the API logs for the errors below.
        </Alert>
      ) : null}

      <PipelineSection
        title="Live Activities (iOS)"
        description="ActivityKit phase updates sent through APNs."
        stats={o.liveActivity}
      />
      <PipelineSection
        title="Surface pushes (Android + Web)"
        description="Expo pushes for Android Live Updates and Web Push for the PWA."
        stats={o.surface}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard title="Surface channels" description="Last 24 hours, per channel.">
          <DataTable
            rows={o.registrations.surfaceChannels}
            rowKey={(r) => r.label}
            emptyMessage="No surface-push jobs yet"
            columns={[
              { key: "channel", header: "Channel", render: (r) => humanizeEnum(r.label) },
              { key: "delivered", header: "Delivered", render: (r) => formatNumber(r.delivered) },
              { key: "failed", header: "Failed", render: (r) => formatNumber(r.failed) },
              { key: "pending", header: "Pending", render: (r) => formatNumber(r.pending) },
            ]}
          />
        </SectionCard>
        <SectionCard
          title="Registered surfaces"
          description="Devices registered for surface pushes."
        >
          <BarList
            data={statusBars(o.registrations.surface, humanizeEnum)}
            emptyMessage="No registrations"
          />
        </SectionCard>
        <SectionCard
          title="Live Activity tokens"
          description="ActivityKit push tokens by APNs environment."
        >
          <BarList
            data={statusBars(o.registrations.liveActivity, humanizeEnum)}
            emptyMessage="No Live Activity tokens"
          />
        </SectionCard>
      </div>

      <SectionCard
        title="Broadcast push tokens"
        description="Devices registered for admin broadcasts and inbox pushes (push_tokens), by app platform."
      >
        <BarList
          data={o.registrations.pushTokens.map((r) => ({
            label: platformLabel(r.label === "unknown" ? null : r.label),
            value: r.tokens,
            hint: `${formatNumber(r.people)} people`,
          }))}
          emptyMessage="No push tokens registered"
        />
      </SectionCard>
    </PageShell>
  );
}
