export const dynamic = "force-dynamic";

import { UsersRound } from "lucide-react";
import { BarList, DonutChart, ProgressRow, StackedColumns } from "@/components/ui/charts";
import { PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { shortDayLabel } from "@/lib/auth-abuse";
import { CIRCLE_TYPE_LABELS, ratio } from "@/lib/circles-stats";
import { humanizeEnum } from "@/lib/display";
import { formatRate } from "@/lib/engagement-stats";
import { CIRCLE_TREND_DAYS, getCirclesOverview } from "@/lib/queries/circles";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const TYPE_SERIES = [
  { key: "family", label: CIRCLE_TYPE_LABELS.family, color: "var(--chart-1)" },
  { key: "partner", label: CIRCLE_TYPE_LABELS.partner, color: "var(--chart-2)" },
  { key: "khatm_group", label: CIRCLE_TYPE_LABELS.khatm_group, color: "var(--chart-3)" },
];

/**
 * Module 16 — Circles. Aggregate health of family / partner / group-khatm
 * circles (docs/CIRCLES.md). Counts only: circles hold family members and
 * children, so no names, nicknames, intentions or per-circle rows are shown.
 */
export default async function CirclesPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/circles");
  const o = await getCirclesOverview();
  const avgSize = ratio(o.members.userMembers + o.members.childMembers, o.active);
  const redemption = ratio(o.invites30d.redeemed, o.invites30d.created);
  const nearbyConversion = ratio(o.nearby30d.consumed, o.nearby30d.sessions);
  const engagedShare = ratio(o.signals7d.circles, o.active);

  return (
    <PageShell
      title="Circles"
      moduleLabel="16"
      icon={<UsersRound className="h-5 w-5" />}
      description="Family, partner and group-khatm circles: growth, membership, invites, khatm progress and nudges. Aggregates only — no names or per-circle data."
    >
      <p className="text-xs text-fg-subtle">
        Figures are cached for up to 5 minutes — updated{" "}
        <time dateTime={o.generatedAt.toISOString()} title={formatDate(o.generatedAt)}>
          {formatRelativeTime(o.generatedAt)}
        </time>
        . Days are UTC.
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active circles"
          value={formatNumber(o.active)}
          hint={`+${formatNumber(o.created30d)} created · ${formatNumber(o.deleted30d)} deleted in 30 days`}
        />
        <StatCard
          label="People in circles"
          value={formatNumber(o.members.people)}
          hint={
            avgSize == null
              ? "No circles yet"
              : `${avgSize.toFixed(1)} members per circle on average`
          }
        />
        <StatCard
          label="Circles active this week"
          value={formatNumber(o.signals7d.circles)}
          hint={`${formatRate(engagedShare)} of circles shared a daily signal in 7 days`}
        />
        <StatCard
          label="Nudges, last 7 days"
          value={formatNumber(o.nudges7d.reduce((sum, r) => sum + r.count, 0))}
          hint="Duas and reminders sent between members"
          trend={o.nudgeTrend}
          accent="var(--chart-3)"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          className="lg:col-span-2"
          title="New circles per day"
          description={`Circles created in the last ${CIRCLE_TREND_DAYS} days, by type.`}
        >
          <StackedColumns
            title={`Circles created per day over the last ${CIRCLE_TREND_DAYS} days, by type`}
            series={TYPE_SERIES}
            columns={o.trend.map((d) => ({
              label: shortDayLabel(d.day),
              values: { family: d.family, partner: d.partner, khatm_group: d.khatm_group },
            }))}
            emptyMessage="No circles created in this period"
          />
        </SectionCard>
        <SectionCard title="Circle types" description="Active (not deleted) circles.">
          <DonutChart
            data={o.byType.map((t) => ({ label: t.label, value: t.value }))}
            centerValue={formatNumber(o.active)}
            centerLabel="circles"
            emptyMessage="No circles yet"
          />
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Circle size"
          description="Current members per active circle (children included)."
        >
          <BarList data={o.sizes} emptyMessage="No circles yet" />
        </SectionCard>
        <SectionCard title="Membership" description="Current memberships in active circles.">
          <div className="space-y-4">
            <BarList
              data={[
                { label: "Adult memberships", value: o.members.userMembers },
                { label: "Child memberships", value: o.members.childMembers },
                { label: "Sharing paused", value: o.members.paused, hint: "member paused sharing" },
                { label: "Joined in 30 days", value: o.members.joined30d },
              ]}
            />
            <p className="text-xs text-fg-subtle">
              {formatNumber(o.transfers.pending)} ownership transfer
              {o.transfers.pending === 1 ? "" : "s"} waiting for an answer ·{" "}
              {formatNumber(o.transfers.created30d)} requested in 30 days.
            </p>
          </div>
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard title="Group khatms" description="Shared Qur'an completions in khatm circles.">
          <div className="space-y-4">
            <BarList
              data={[
                { label: "Active", value: o.khatms.active },
                { label: "Completed (all time)", value: o.khatms.completed },
                { label: "Completed in 30 days", value: o.khatms.completed30d },
                { label: "Extra rounds started", value: o.khatms.extraRounds },
              ]}
            />
            <ProgressRow
              label={`Parts done in active khatms (${formatNumber(o.khatms.partsDone)} / ${formatNumber(o.khatms.partsTotal)})`}
              value={o.khatms.partsDone}
              total={o.khatms.partsTotal}
            />
            <p className="text-xs text-fg-subtle">
              {formatNumber(o.khatms.partsUnclaimed)} parts still unclaimed ·{" "}
              {o.khatms.avgDaysToComplete == null
                ? "no khatm completed yet"
                : `${o.khatms.avgDaysToComplete.toFixed(1)} days to complete on average`}
              .
            </p>
          </div>
        </SectionCard>
        <SectionCard title="Invites & nearby join" description="Last 30 days.">
          <div className="space-y-4">
            <ProgressRow
              label={`Invite codes redeemed (${formatNumber(o.invites30d.redeemed)} / ${formatNumber(o.invites30d.created)})`}
              value={o.invites30d.redeemed}
              total={o.invites30d.created}
            />
            <p className="text-xs text-fg-subtle">
              {formatNumber(o.invites30d.uses)} joins by code · {formatNumber(o.invites30d.revoked)}{" "}
              revoked · redemption {formatRate(redemption)}.
            </p>
            <ProgressRow
              label={`Nearby sessions that added someone (${formatNumber(o.nearby30d.consumed)} / ${formatNumber(o.nearby30d.sessions)})`}
              value={o.nearby30d.consumed}
              total={o.nearby30d.sessions}
              color="var(--chart-2)"
            />
            <BarList
              data={o.nearby30d.requests.map((r) => ({
                label: `Nearby requests ${humanizeEnum(r.status)}`,
                value: r.count,
              }))}
              emptyMessage="No nearby join requests"
            />
            <p className="text-xs text-fg-subtle">
              Nearby conversion {formatRate(nearbyConversion)}.
            </p>
          </div>
        </SectionCard>
        <SectionCard title="Kids mode" description="Child profiles (counts only).">
          <BarList
            data={[
              { label: "Child profiles", value: o.children.total },
              { label: "With a linked device", value: o.children.linkedDevices },
              { label: "Graduated", value: o.children.graduated },
              { label: "Added in 30 days", value: o.children.created30d },
            ]}
            emptyMessage="No child profiles"
          />
        </SectionCard>
      </div>

      <SectionCard title="Nudges by kind" description="Last 7 days.">
        <BarList
          data={o.nudges7d.map((r) => ({ label: humanizeEnum(r.kind), value: r.count }))}
          emptyMessage="No nudges sent in the last 7 days"
        />
      </SectionCard>
    </PageShell>
  );
}
