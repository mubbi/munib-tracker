export const dynamic = "force-dynamic";

import {
  INBOX_READ_RETENTION_DAYS,
  INBOX_UNREAD_RETENTION_DAYS,
} from "@munib-tracker/shared/admin-ops";
import { Server } from "lucide-react";
import { ApiCronCard } from "@/components/platform/api-cron-card";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ProgressRow } from "@/components/ui/charts";
import { DescriptionList } from "@/components/ui/description-list";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { ADMIN_CRON_HTTP_BUCKETS, PROCESS_BROADCASTS_BUCKET } from "@/lib/admin-cron-buckets";
import { describeApiCronJobs } from "@/lib/api-cron-health";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { probeAdminDatabase } from "@/lib/db-probe";
import { hrefIfAllowed } from "@/lib/module-links";
import {
  adminCronConfig,
  adminCronRedisConfigured,
  describeCronHealth,
  fetchApiHealth,
  probeContentCdns,
} from "@/lib/platform";
import type { QuotaState } from "@/lib/platform-ops";
import {
  getLatestApiCronRuns,
  getLatestCronRun,
  getMigrationJournalStatus,
} from "@/lib/queries/metrics";
import { getDatabaseOpsStats } from "@/lib/queries/platform-ops";
import { getAuthThrottleStats, getMasjidQuotaStats } from "@/lib/redis/ops-stats";
import { formatBytes, formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const QUOTA_COLORS: Record<QuotaState, string> = {
  ok: "var(--chart-1)",
  high: "var(--chart-4)",
  spent: "var(--chart-5)",
};

function scanLabel(scan: { count: number; truncated: boolean }): string {
  return `${formatNumber(scan.count)}${scan.truncated ? "+" : ""}`;
}

const REDIS_UNAVAILABLE =
  "Needs the API's Redis: set REDIS_URL (and REDIS_KEY_PREFIX if the API uses one) on the admin.";

export default async function PlatformPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/platform");
  const [health, migrations, latestCron, apiCronRuns, db, dbStats, masjid, throttles, cdns] =
    await Promise.all([
      fetchApiHealth(),
      getMigrationJournalStatus(),
      getLatestCronRun(PROCESS_BROADCASTS_BUCKET),
      getLatestApiCronRuns().catch(() => null),
      probeAdminDatabase(),
      getDatabaseOpsStats(),
      getMasjidQuotaStats(),
      getAuthThrottleStats(),
      probeContentCdns(),
    ]);
  const cdnDown = cdns.filter((c) => !c.ok);
  const throttled = throttles.available
    ? throttles.limiters.reduce((sum, l) => sum + l.atLimit, 0)
    : 0;
  const apiCronJobs = apiCronRuns
    ? describeApiCronJobs(apiCronRuns.latest, apiCronRuns.lastErrors, new Date())
    : null;
  const cronRedis = adminCronRedisConfigured();
  const cron = describeCronHealth({ latest: latestCron, ...adminCronConfig() });
  const bucket = ADMIN_CRON_HTTP_BUCKETS.find((b) => b.id === PROCESS_BROADCASTS_BUCKET);
  const cronHistoryHref = hrefIfAllowed(session.role, "/notifications");
  const ossFailuresHref = hrefIfAllowed(session.role, "/oss-failures");

  return (
    <PageShell
      title="Platform"
      moduleLabel="10"
      icon={<Server className="h-5 w-5" />}
      description="API liveness, the broadcast cron, database size and growth, masjid-finder quotas, auth throttles and the content CDNs."
    >
      {cdns.length > 0 && cdnDown.length === cdns.length ? (
        <Alert variant="error" title="Content CDNs unreachable">
          No Qur'an / hadith source answered from this server. Downloads of extra editions may be
          failing for users too — check{" "}
          {ossFailuresHref ? (
            <AdminLink href={ossFailuresHref}>OSS download failures</AdminLink>
          ) : (
            "OSS download failures"
          )}
          .
        </Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="API health"
          value={health.ok ? "OK" : "FAIL"}
          accent={health.ok ? "var(--chart-1)" : "var(--chart-5)"}
          hint={health.httpStatus ? `HTTP ${health.httpStatus}` : health.error}
        />
        <StatCard
          label="Admin database"
          value={db.connected && db.adminTables ? "OK" : "FAIL"}
          accent={db.connected && db.adminTables ? "var(--chart-1)" : "var(--chart-5)"}
          hint={db.connected ? `${db.database} on ${db.host}` : (db.errorCode ?? "not connected")}
        />
        <StatCard
          label="Broadcast cron"
          value={cron.label}
          accent={cron.ok ? "var(--chart-1)" : "var(--chart-4)"}
          hint={
            latestCron
              ? `Last run ${formatRelativeTime(latestCron.startedAt)} (${latestCron.status})`
              : "No cron_runs rows yet"
          }
          href={cronHistoryHref}
        />
        <StatCard
          label="Applied migrations"
          value={migrations ? formatNumber(migrations.applied) : "—"}
          hint={
            migrations
              ? (migrations.latestName ?? "No migrations applied")
              : "migrations table unavailable"
          }
        />
      </div>

      <SectionCard
        title="API liveness"
        description="GET /api/v1/health only reports liveness; dependency detail is not exposed publicly."
        action={
          <Badge variant={health.ok ? "brand" : "danger"} dot>
            {health.ok ? "Healthy" : "Unhealthy"}
          </Badge>
        }
      >
        <DescriptionList
          items={[
            { term: "Status", description: health.status ?? "— (no JSON status in the body)" },
            {
              term: "HTTP",
              description: health.httpStatus != null ? String(health.httpStatus) : "—",
            },
            {
              term: "Round trip",
              description: health.latencyMs != null ? `${formatNumber(health.latencyMs)} ms` : "—",
            },
            { term: "Error", description: health.error ?? "—" },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Broadcast cron"
        description={
          bucket
            ? `${bucket.description}. Expected schedule: ${bucket.scheduleUtc} (UTC).`
            : undefined
        }
        action={
          <Badge variant={cron.ok ? "brand" : "warning"} dot>
            {cron.label}
          </Badge>
        }
      >
        <DescriptionList
          items={[
            {
              term: "Last run",
              description: latestCron
                ? `${formatDate(latestCron.startedAt)} (${formatRelativeTime(latestCron.startedAt)})`
                : "—",
            },
            { term: "Last status", description: latestCron?.status ?? "—" },
            {
              term: "Duration",
              description:
                latestCron?.durationMs != null ? `${formatNumber(latestCron.durationMs)} ms` : "—",
            },
            {
              term: "Last error",
              description: latestCron?.errorMessage ? (
                <span className="break-words text-danger">{latestCron.errorMessage}</span>
              ) : (
                "—"
              ),
            },
            {
              term: "Leader lock",
              description: cronRedis
                ? "Redis lock configured (REDIS_URL)"
                : "No REDIS_URL — runs fail open; batch claims still prevent double sends",
            },
          ]}
        />
      </SectionCard>

      <ApiCronCard jobs={apiCronJobs} />

      <SectionCard
        title="Admin database"
        action={
          <Badge variant={db.connected && db.adminTables ? "brand" : "danger"} dot>
            {db.connected ? (db.adminTables ? "Connected" : "Admin tables missing") : "Down"}
          </Badge>
        }
      >
        <DescriptionList
          items={[
            { term: "Database", description: db.database || "—" },
            { term: "Host", description: db.host ? `${db.host}:${db.port}` : "—" },
            { term: "Admin tables", description: db.adminTables ? "Present" : "Missing" },
            {
              term: "Error",
              description: db.errorCode
                ? `${db.errorCode}${db.pgCode ? ` (${db.pgCode})` : ""}`
                : "—",
            },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Database size"
        description={
          dbStats
            ? `Whole database ${formatBytes(dbStats.databaseBytes)} — largest tables (rows are the planner's estimate). Cached 5 min.`
            : "Size stats unavailable (database query failed)."
        }
      >
        {dbStats ? (
          <DataTable
            rows={dbStats.tables}
            rowKey={(t) => t.name}
            emptyMessage="No tables found"
            columns={[
              {
                key: "name",
                header: "Table",
                render: (t) => <code className="text-xs">{t.name}</code>,
              },
              { key: "size", header: "Size (incl. indexes)", render: (t) => formatBytes(t.bytes) },
              {
                key: "rows",
                header: "Rows (≈)",
                render: (t) =>
                  t.estimatedRows == null ? "not analyzed" : formatNumber(t.estimatedRows),
              },
            ]}
          />
        ) : null}
      </SectionCard>

      {dbStats ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard
            title="In-app inbox"
            description={`in_app_notifications grows by one row per linked user per broadcast. The API's inbox sweep deletes read rows after ${INBOX_READ_RETENTION_DAYS} days and every row after ${INBOX_UNREAD_RETENTION_DAYS} days (broadcast totals are kept on the broadcast).`}
          >
            <DescriptionList
              items={[
                { term: "Rows", description: formatNumber(dbStats.inbox.total) },
                { term: "Unread", description: formatNumber(dbStats.inbox.unread) },
                {
                  term: "From broadcasts",
                  description: formatNumber(dbStats.inbox.fromBroadcasts),
                },
                {
                  term: "Due for cleanup",
                  description: (
                    <span>
                      {formatNumber(dbStats.inbox.purgeable)}
                      <span className="block text-xs text-fg-subtle">
                        Stays high only if the inbox sweep isn't running — see API cron jobs.
                      </span>
                    </span>
                  ),
                },
                {
                  term: "Oldest row",
                  description: dbStats.inbox.oldestAt
                    ? `${formatDate(dbStats.inbox.oldestAt)} (${formatRelativeTime(dbStats.inbox.oldestAt)})`
                    : "—",
                },
              ]}
            />
          </SectionCard>
          <SectionCard
            title="Guest cleanup backlog"
            description={`The API deletes unverified guests ${dbStats.guestCleanup.purgeAfterDays} days after sign-up by default (GUEST_PURGE_AFTER_DAYS), at most hourly from the surface-push cron (up to 5,000 per sweep).`}
          >
            <DescriptionList
              items={[
                {
                  term: "Unverified guests",
                  description: formatNumber(dbStats.guestCleanup.unverified),
                },
                {
                  term: `Older than ${dbStats.guestCleanup.purgeAfterDays} days`,
                  description: (
                    <span>
                      {formatNumber(dbStats.guestCleanup.eligible)}{" "}
                      <span className="text-fg-subtle">
                        — should be near 0 while the cleanup runs (assumes the default window)
                      </span>
                    </span>
                  ),
                },
              ]}
            />
          </SectionCard>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Masjid finder quotas"
          description={
            masjid.available
              ? `Today's upstream budgets (Geoapify plan: ${formatNumber(masjid.geoapifyCredits)} credits/day). When one is spent the API answers from cache or falls back to Overpass.`
              : REDIS_UNAVAILABLE
          }
        >
          {masjid.available ? (
            <div className="space-y-4">
              {masjid.counters.map((c) => (
                <ProgressRow
                  key={c.id}
                  label={`${c.label} — ${formatNumber(c.used)} / ${formatNumber(c.limit)}`}
                  value={c.used}
                  total={c.limit}
                  color={QUOTA_COLORS[c.state]}
                />
              ))}
              <p className="text-xs text-fg-subtle">
                {scanLabel(masjid.cachedCells)} map areas cached. Counts only — cached areas are
                locations, so their keys are never shown.
              </p>
            </div>
          ) : null}
        </SectionCard>

        <SectionCard
          title="Auth throttles"
          description={
            throttles.available
              ? "Clients (IP, device or token) with a live rate-limit window per auth route, and how many are at the limit right now (their next call gets a 429). Counts only."
              : REDIS_UNAVAILABLE
          }
          action={
            throttles.available ? (
              <Badge variant={throttled > 0 ? "warning" : "brand"} dot>
                {formatNumber(throttled)} at limit
              </Badge>
            ) : undefined
          }
        >
          {throttles.available ? (
            <div className="space-y-3">
              <DataTable
                rows={throttles.limiters}
                rowKey={(l) => l.kind}
                columns={[
                  { key: "route", header: "Limiter", render: (l) => l.label },
                  {
                    key: "limit",
                    header: "Limit",
                    render: (l) => `${formatNumber(l.limit)} / ${l.window}`,
                  },
                  {
                    key: "tracked",
                    header: "Clients",
                    render: (l) => scanLabel({ count: l.tracked, truncated: l.truncated }),
                  },
                  {
                    key: "atLimit",
                    header: "At limit",
                    render: (l) =>
                      l.atLimit > 0 ? (
                        <Badge variant="warning">{formatNumber(l.atLimit)}</Badge>
                      ) : (
                        "0"
                      ),
                  },
                ]}
              />
              <p className="text-xs text-fg-subtle">
                {scanLabel(throttles.tvPairings)} TV pairing code(s) waiting to be claimed (each
                lives 10 minutes).
              </p>
            </div>
          ) : null}
        </SectionCard>
      </div>

      <SectionCard
        title="Content CDNs"
        description="Where the app downloads extra Qur'an editions and hadith collections: jsDelivr first, GitHub raw as the mirror. Probed from this server with a HEAD request, cached 5 min."
        action={
          <Badge variant={cdnDown.length === 0 ? "brand" : "warning"} dot>
            {cdnDown.length === 0 ? "All reachable" : `${cdnDown.length} failing`}
          </Badge>
        }
      >
        <DataTable
          rows={cdns}
          rowKey={(c) => c.id}
          columns={[
            { key: "source", header: "Source", render: (c) => c.label },
            {
              key: "status",
              header: "Status",
              render: (c) => (
                <Badge variant={c.ok ? "brand" : "danger"} dot>
                  {c.ok ? `OK${c.httpStatus ? ` (${c.httpStatus})` : ""}` : (c.problem ?? "Failed")}
                </Badge>
              ),
            },
            {
              key: "latency",
              header: "Round trip",
              render: (c) => (c.latencyMs != null ? `${formatNumber(c.latencyMs)} ms` : "—"),
            },
          ]}
        />
      </SectionCard>
    </PageShell>
  );
}
