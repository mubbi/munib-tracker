export const dynamic = "force-dynamic";

import { RefreshCw } from "lucide-react";
import { BarList } from "@/components/ui/charts";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { clientOsLabel, pushTokenKindLabel } from "@/lib/display";
import { getSyncEntityCounts, getSyncOverview } from "@/lib/queries/media";
import { formatDate, formatNumber, formatPercent } from "@/lib/utils";

export default async function SyncPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/sync");
  const [overview, entityCounts] = await Promise.all([getSyncOverview(), getSyncEntityCounts()]);
  const { sessions, pushTokens, sync } = overview;

  return (
    <PageShell
      title="Sync & devices"
      moduleLabel="8"
      icon={<RefreshCw className="h-5 w-5" />}
      description="Signed-in sessions, push-capable devices and cloud-sync volume. Aggregates only."
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active sessions"
          value={formatNumber(sessions.active)}
          hint={`Refresh token still valid · ${formatNumber(sessions.total)} ever created`}
        />
        <StatCard
          label="Push tokens"
          value={formatNumber(pushTokens.total)}
          hint={`${formatNumber(pushTokens.users)} accounts · ${formatPercent(pushTokens.withTimeZone, pushTokens.total)} report a time zone`}
        />
        <StatCard
          label="Sync records"
          value={formatNumber(sync.live)}
          hint={`Live records · ${formatNumber(sync.deleted)} deleted (tombstones)`}
        />
        <StatCard
          label="Accounts syncing"
          value={formatNumber(sync.users)}
          hint="Accounts with at least one sync record"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Push tokens by device OS"
          description="Older app builds don't report the OS."
        >
          <BarList
            data={pushTokens.byClientPlatform.map((r) => ({
              label: clientOsLabel(r.key),
              value: r.count,
            }))}
            colorByIndex
            emptyMessage="No push tokens"
          />
        </SectionCard>
        <SectionCard
          title="Push channels"
          description="Expo push (iOS / Android apps), Web Push (PWA), plus Live Activity and Android Live Update / PWA surface registrations."
        >
          <BarList
            data={[
              ...pushTokens.byKind.map((r) => ({
                label: pushTokenKindLabel(r.key),
                value: r.count,
              })),
              { label: "Live Activity tokens (iOS)", value: overview.liveActivityTokens },
              {
                label: "Surface push registrations (active)",
                value: overview.surfacePush.active,
                hint: `${formatNumber(overview.surfacePush.total)} total`,
              },
            ]}
            colorByIndex
            emptyMessage="No device registrations"
          />
        </SectionCard>
      </div>

      <SectionCard
        title="Records by entity"
        description="Latest update is the server write time (UTC), not the device clock."
      >
        <DataTable
          rows={entityCounts}
          rowKey={(r) => r.entity}
          emptyMessage="No sync records"
          columns={[
            { key: "entity", header: "Entity", render: (r) => r.entity },
            { key: "live", header: "Live", render: (r) => formatNumber(Number(r.live)) },
            { key: "deleted", header: "Deleted", render: (r) => formatNumber(Number(r.deleted)) },
            { key: "users", header: "Accounts", render: (r) => formatNumber(Number(r.users)) },
            { key: "latest", header: "Latest update", render: (r) => formatDate(r.latest) },
          ]}
        />
      </SectionCard>

      <SectionCard title="Privacy">
        <p className="text-sm text-fg-muted">
          Sync payloads are opaque user data (vault entities are end-to-end encrypted). This view
          shows aggregates only — never browse individual record blobs from the admin console.
        </p>
      </SectionCard>
    </PageShell>
  );
}
