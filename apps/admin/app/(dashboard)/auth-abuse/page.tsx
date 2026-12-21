export const dynamic = "force-dynamic";

import { GUEST_PURGE_DEFAULT_DAYS } from "@munib-tracker/shared/guest-retention";
import { ShieldX } from "lucide-react";
import { StackedColumns } from "@/components/ui/charts";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FilterBar } from "@/components/ui/filter-bar";
import { PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { AUTH_ABUSE_MAX_CHART_DAYS, abuseWindowLabel, shortDayLabel } from "@/lib/auth-abuse";
import { hasActiveFilters, parseDateRangeParams } from "@/lib/filters";
import { hrefIfAllowed } from "@/lib/module-links";
import { getAbuseSignals, getAuthAbuseStats } from "@/lib/queries/metrics";
import { formatNumber } from "@/lib/utils";

type AuthAbusePageProps = {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
};

const SIGNUP_SERIES = [
  { key: "linked", label: "Linked accounts", color: "var(--chart-1)" },
  { key: "verifiedGuests", label: "Verified guests", color: "var(--chart-2)" },
  { key: "unverifiedGuests", label: "Unverified guests", color: "var(--chart-5)" },
];

const SESSION_SERIES = [{ key: "sessions", label: "Sign-ins", color: "var(--chart-3)" }];

export default async function AuthAbusePage({ searchParams }: AuthAbusePageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/auth-abuse");
  const params = await searchParams;
  const { from, to, preset } = parseDateRangeParams(params);
  const filterActive = hasActiveFilters(params.period, params.from, params.to);
  const [stats, abuse] = await Promise.all([getAuthAbuseStats({ from, to }), getAbuseSignals()]);

  const windowLabel = abuseWindowLabel(preset, stats.window.isDefault);
  const people = stats.signups.linked + stats.signups.verifiedGuests;
  const newGuests = stats.signups.verifiedGuests + stats.signups.unverifiedGuests;
  const unverifiedShare = newGuests > 0 ? stats.signups.unverifiedGuests / newGuests : 0;
  const chartNote =
    stats.window.chartDays >= AUTH_ABUSE_MAX_CHART_DAYS && !stats.window.isDefault
      ? ` Charts show the last ${AUTH_ABUSE_MAX_CHART_DAYS} days of the period.`
      : "";

  const signupColumns = stats.signupsByDay.map((d) => ({
    label: shortDayLabel(d.day),
    values: {
      linked: d.linked,
      verifiedGuests: d.verifiedGuests,
      unverifiedGuests: d.unverifiedGuests,
    },
  }));
  const sessionColumns = stats.sessionsByDay.map((d) => ({
    label: shortDayLabel(d.day),
    values: { sessions: d.count },
  }));

  return (
    <PageShell
      title="Auth & abuse"
      moduleLabel="9"
      icon={<ShieldX className="h-5 w-5" />}
      description="Sign-ins and new accounts over time, with crawler-like guest sign-ups split out, plus content-report and feedback volume. Days are UTC."
    >
      <FilterBar action="/auth-abuse" active={filterActive} applyLabel="Apply">
        <DateRangeFields period={preset ?? params.period} from={params.from} to={params.to} />
      </FilterBar>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={`Sign-ins (${windowLabel})`}
          value={formatNumber(stats.sessions)}
          hint="New auth sessions, guests included"
        />
        <StatCard
          label={`New people (${windowLabel})`}
          value={formatNumber(people)}
          hint={`${formatNumber(stats.signups.linked)} linked · ${formatNumber(stats.signups.verifiedGuests)} verified guests`}
          href={hrefIfAllowed(session.role, "/users")}
        />
        <StatCard
          label={`Unverified guest sign-ups (${windowLabel})`}
          value={formatNumber(stats.signups.unverifiedGuests)}
          hint={
            newGuests > 0
              ? `${Math.round(unverifiedShare * 100)}% of new guests — crawler renders or one-off visits`
              : "No new guests"
          }
          accent="var(--chart-5)"
          href={hrefIfAllowed(
            session.role,
            "/users",
            "/users?accountType=guest&guestQuality=unverified",
          )}
        />
        <StatCard
          label="Open reports"
          value={formatNumber(abuse.pendingReports)}
          hint={`${formatNumber(abuse.reports24h)} new in 24h · ${formatNumber(abuse.reports7d)} in 7d`}
          href={hrefIfAllowed(session.role, "/reports", "/reports?status=open")}
        />
        <StatCard
          label="Feedback (24h)"
          value={formatNumber(abuse.feedback24h)}
          hint={`${formatNumber(abuse.feedback7d)} in the last 7 days`}
          href={hrefIfAllowed(session.role, "/feedback")}
        />
      </div>

      <SectionCard
        title="New accounts per day"
        description={`A rising unverified-guest band while linked and verified counts stay flat means a crawler is creating guest accounts.${chartNote}`}
      >
        <StackedColumns
          title={`New accounts per UTC day for the ${windowLabel}, split into linked accounts, verified guests and unverified guests`}
          columns={signupColumns}
          series={SIGNUP_SERIES}
          emptyMessage="No new accounts in this period"
        />
      </SectionCard>

      <SectionCard
        title="Sign-ins per day"
        description={`New auth sessions per UTC day, guests included.${chartNote}`}
      >
        <StackedColumns
          title={`Sign-ins per UTC day for the ${windowLabel}`}
          columns={sessionColumns}
          series={SESSION_SERIES}
          emptyMessage="No sign-ins in this period"
        />
      </SectionCard>

      <SectionCard title="What counts as unverified?">
        <p className="text-sm text-fg-muted">
          A guest is unverified while it has a single session that was never refreshed and owns no
          data — what a search-engine or AI crawler render leaves behind, or someone who opened the
          app once for a few minutes. Known crawlers can no longer create guest accounts, and the
          API deletes unverified guests that own no data {GUEST_PURGE_DEFAULT_DAYS} days after
          sign-up by default. Unverified guests never count towards people or active-user totals.
        </p>
      </SectionCard>
    </PageShell>
  );
}
