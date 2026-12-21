export const dynamic = "force-dynamic";

import {
  Activity,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Flag,
  LayoutDashboard,
  MessageSquare,
  ShieldQuestion,
  Smartphone,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { BarList, DonutChart, StackedColumns } from "@/components/ui/charts";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select } from "@/components/ui/input";
import { PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { localeLabel, platformLabel, providerLabel, totalUsersHint } from "@/lib/dashboard-format";
import { getAdminEnv } from "@/lib/env";
import { CLIENT_PLATFORMS, clientPlatformLabel } from "@/lib/filter-options";
import { hasActiveFilters, parseClientPlatform, parseDateRangeParams } from "@/lib/filters";
import { canAccessModule, canViewUserData, NAV_ITEMS } from "@/lib/permissions";
import { getAttentionItems } from "@/lib/queries/attention";
import { getDashboardAlertSignals, getDashboardMetrics } from "@/lib/queries/metrics";
import { formatDate, formatNumber } from "@/lib/utils";

type DashboardPageProps = {
  searchParams: Promise<{ period?: string; from?: string; to?: string; platform?: string }>;
};

const SIGNUP_SERIES = [
  { key: "linked", label: "Linked accounts", color: "var(--chart-1)" },
  { key: "verifiedGuests", label: "Verified guests", color: "var(--chart-2)" },
  {
    key: "unverifiedGuests",
    label: "Unverified guests",
    color: "color-mix(in oklab, var(--fg-faint) 55%, transparent)",
  },
];

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/dashboard");
  const params = await searchParams;
  const { from, to, preset } = parseDateRangeParams(params);
  const platform = parseClientPlatform(params.platform);
  const filterActive = hasActiveFilters(params.period, params.from, params.to, params.platform);
  const [metrics, alertSignals, attention] = await Promise.all([
    getDashboardMetrics({ from, to, platform }),
    getDashboardAlertSignals(),
    getAttentionItems(session.role),
  ]);
  const env = getAdminEnv();

  // Drill-down links only for modules this admin can open.
  const linkIf = (module: string, href: string = module) => {
    const item = NAV_ITEMS.find((n) => n.href === module);
    return item && canAccessModule(session.role, item) ? href : undefined;
  };
  const showUserLinks = canViewUserData(session.role);

  const reportSpike =
    alertSignals.reports24h >= 10 &&
    alertSignals.reports24h > ((alertSignals.reports7d - alertSignals.reports24h) / 6) * 3;
  const cronStalled =
    !env.CRON_DISABLED &&
    alertSignals.cronAgeMs != null &&
    alertSignals.cronAgeMs > 26 * 60 * 60 * 1000;

  const providerData = metrics.signupsByProvider.map((r) => ({
    label: providerLabel(r.provider),
    value: Number(r.count),
  }));
  const platformData = metrics.platformSessions.map((r) => ({
    label: platformLabel(r.platform),
    value: Number(r.count),
  }));
  const localeData = metrics.localeDist.map((r) => ({
    label: localeLabel(r.label),
    value: r.count,
  }));
  // Only `from` / `to` reach the user counts — the platform filter can't (users have no platform).
  const periodActive = Boolean(from || to);
  const inPeriod = periodActive ? " (in the selected period)" : "";
  const reportsHref = linkIf("/reports", "/reports?status=open");
  const cronHref = linkIf("/notifications");
  const accountMix = [
    { label: "Linked", value: metrics.linkedUsers },
    { label: "Verified guests", value: metrics.guestUsers },
  ];
  const guestsSeen = metrics.guestUsers + metrics.unverifiedGuests;
  const unverifiedShare = guestsSeen > 0 ? metrics.unverifiedGuests / guestsSeen : 0;
  const signupColumns = metrics.signupTrend.map((d) => ({
    label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
    values: {
      linked: d.linked,
      verifiedGuests: d.verifiedGuests,
      unverifiedGuests: d.unverifiedGuests,
    },
  }));
  const openWork = attention.filter((item) => item.count > 0);

  return (
    <PageShell
      title="Executive dashboard"
      moduleLabel="1"
      icon={<LayoutDashboard className="h-5 w-5" />}
      description="Munib product health — people, open work, sign-ups and engagement."
    >
      {env.CRON_DISABLED ? (
        <Alert variant="warning">
          CRON_DISABLED is set — scheduled broadcast jobs are not running.
        </Alert>
      ) : null}
      {reportSpike ? (
        <Alert variant="warning">
          Content report spike: {formatNumber(alertSignals.reports24h)} in the last 24h (
          {formatNumber(alertSignals.pendingReports)} open).
          {reportsHref ? (
            <>
              {" "}
              <AdminLink href={reportsHref}>Review reports →</AdminLink>
            </>
          ) : null}
        </Alert>
      ) : null}
      {cronStalled ? (
        <Alert variant="warning">
          No cron run recorded in over 26h
          {alertSignals.latestCronRunAt
            ? ` (last: ${formatDate(alertSignals.latestCronRunAt)})`
            : ""}{" "}
          — scheduled jobs may be stalled.
          {cronHref ? (
            <>
              {" "}
              <AdminLink href={cronHref}>Cron history →</AdminLink>
            </>
          ) : null}
        </Alert>
      ) : null}

      {attention.length > 0 ? (
        <section aria-labelledby="attention-heading" className="glass-card overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-muted/30 px-4 py-3 sm:px-6">
            <h2 id="attention-heading" className="text-sm font-semibold text-fg">
              Needs attention
            </h2>
            {openWork.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> All clear
              </span>
            ) : null}
          </div>
          <ul className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
            {attention.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-hover/60 sm:px-6"
                >
                  <span
                    className={
                      item.count > 0
                        ? "min-w-[2.5rem] text-2xl font-semibold tabular-nums text-warning"
                        : "min-w-[2.5rem] text-2xl font-semibold tabular-nums text-fg-faint"
                    }
                  >
                    {formatNumber(item.count)}
                  </span>
                  <span className="min-w-0 flex-1 text-sm text-fg-muted">{item.label}</span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-fg-faint transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <FilterBar action="/dashboard" active={filterActive} applyLabel="Apply filters">
        <DateRangeFields period={preset ?? params.period} from={params.from} to={params.to} />
        <FilterField label="Platform (Client platforms chart only)">
          <Select
            name="platform"
            defaultValue={params.platform ?? ""}
            className={FILTER_CONTROL_CLASS}
            aria-label="Platform — filters only the Client platforms chart"
          >
            <option value="">All platforms</option>
            {CLIENT_PLATFORMS.map((value) => (
              <option key={value} value={value}>
                {clientPlatformLabel(value)}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      {metrics.periodSignups !== undefined ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard
            label="Sign-ups in period"
            value={formatNumber(metrics.periodSignups)}
            icon={<UserPlus className="h-4 w-4" />}
            accent="var(--chart-1)"
            hint="Linked + verified guests"
          />
          <StatCard
            label="Active people in period"
            value={formatNumber(metrics.periodActiveUsers ?? 0)}
            icon={<Activity className="h-4 w-4" />}
            accent="var(--chart-3)"
            hint="Signed in or refreshed a session"
          />
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="People (all time)"
          value={formatNumber(metrics.totalUsers)}
          icon={<Users className="h-4 w-4" />}
          accent="var(--chart-1)"
          href={showUserLinks ? "/users" : undefined}
          hint={totalUsersHint({
            periodSignups: metrics.periodSignups,
            signups30d: metrics.signups30d,
            preset,
            from,
            to,
          })}
        />
        <StatCard
          label="Daily active people"
          value={formatNumber(metrics.dau)}
          icon={<Activity className="h-4 w-4" />}
          accent="var(--chart-3)"
          hint="Session activity in the last 24h"
        />
        <StatCard
          label="Weekly / monthly active"
          value={`${formatNumber(metrics.wau)} / ${formatNumber(metrics.mau)}`}
          icon={<CalendarDays className="h-4 w-4" />}
          accent="var(--chart-6)"
          hint="Last 7 / 30 days"
        />
        <StatCard
          label="Sign-ups 7d / 30d"
          value={`${formatNumber(metrics.signups7d)} / ${formatNumber(metrics.signups30d)}`}
          icon={<UserPlus className="h-4 w-4" />}
          accent="var(--chart-2)"
          hint="Linked + verified guests · always the last 7 / 30 days"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open content reports"
          value={formatNumber(metrics.pendingContentReports)}
          icon={<Flag className="h-4 w-4" />}
          accent="var(--chart-5)"
          href={linkIf("/reports", "/reports?status=open")}
        />
        <StatCard
          label="Feedback 7d / 30d"
          value={`${formatNumber(metrics.feedback7d)} / ${formatNumber(metrics.feedback30d)}`}
          icon={<MessageSquare className="h-4 w-4" />}
          accent="var(--chart-4)"
          href={linkIf("/feedback", "/feedback?period=7d")}
        />
        <StatCard
          label="Open / processing broadcasts"
          value={`${formatNumber(metrics.openBroadcasts)} / ${formatNumber(metrics.processingBroadcasts)}`}
          icon={<Bell className="h-4 w-4" />}
          accent="var(--chart-3)"
          href={linkIf("/notifications", "/notifications/broadcasts")}
        />
        <StatCard
          label="Platforms gated"
          value={`${formatNumber(metrics.gatedPlatforms)} / ${formatNumber(metrics.supportedPlatforms)}`}
          icon={<Smartphone className="h-4 w-4" />}
          accent="var(--chart-2)"
          href={linkIf("/versions")}
          hint="Platforms with a version policy"
        />
      </div>

      <SectionCard
        title="Daily sign-ups"
        description="New accounts per day, last 30 days (UTC). Hover a column for the breakdown."
      >
        <StackedColumns
          title="New accounts per day for the last 30 days, split into linked accounts, verified guests and unverified guests"
          columns={signupColumns}
          series={SIGNUP_SERIES}
          emptyMessage="No sign-ups in the last 30 days"
        />
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Account mix"
          description={`Linked accounts vs verified guests${inPeriod}`}
        >
          <DonutChart data={accountMix} centerLabel="people" emptyMessage="No users" />
        </SectionCard>
        <SectionCard
          title="Guest quality"
          icon={<ShieldQuestion className="h-5 w-5" />}
          description={`Guests are only counted once a person is evident${inPeriod}`}
        >
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs font-medium text-fg-subtle">Verified guests</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {formatNumber(metrics.guestUsers)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-fg-subtle">Unverified (excluded)</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-fg-subtle">
                {formatNumber(metrics.unverifiedGuests)}
                {guestsSeen > 0 ? (
                  <span className="ml-2 text-sm font-medium">
                    {Math.round(unverifiedShare * 100)}%
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>
          <p className="mt-4 text-sm/6 text-fg-muted">
            A guest counts once it came back, stayed past a token refresh (~15 min), registered for
            push, or sent feedback or a report. Unverified guests had one short session and nothing
            else: search-engine and AI crawler renders from before bot filtering, plus people who
            opened the app once and left. Crawlers and headless browsers no longer get guest
            accounts, and the API deletes unverified guests that own no data 30 days after sign-up
            (GUEST_PURGE_AFTER_DAYS).
          </p>
          {showUserLinks ? (
            <p className="mt-3 text-sm">
              <AdminLink href="/users?accountType=guest&guestQuality=unverified">
                Review unverified guests →
              </AdminLink>
            </p>
          ) : null}
          <p className="mt-3 font-mono text-xs text-fg-faint">
            Raw users rows, all time (incl. unverified): {formatNumber(metrics.rawUserRows)}
          </p>
        </SectionCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title="Sign-ups by provider" description="Linked accounts only">
          <DonutChart data={providerData} centerLabel="identities" emptyMessage="No providers" />
        </SectionCard>
        <SectionCard
          title="Client platforms"
          description={
            platform
              ? `People with a ${clientPlatformLabel(platform)} push token`
              : "People with a push token, by device platform"
          }
        >
          <DonutChart data={platformData} centerLabel="people" emptyMessage="No platform data" />
        </SectionCard>
        <SectionCard title="Device languages" description="Push-registered devices by app language">
          <BarList
            data={localeData}
            maxRows={8}
            color="var(--chart-2)"
            emptyMessage="No locale data"
          />
        </SectionCard>
      </div>
    </PageShell>
  );
}
