export const dynamic = "force-dynamic";

import { Server } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DescriptionList } from "@/components/ui/description-list";
import { PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { adminCronRedisConfigured, fetchApiHealth } from "@/lib/platform";
import { getMigrationJournalStatus } from "@/lib/queries/metrics";
import { formatDate, formatNumber } from "@/lib/utils";

export default async function PlatformPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/platform");
  const [health, migrations] = await Promise.all([fetchApiHealth(), getMigrationJournalStatus()]);
  const cronRedis = adminCronRedisConfigured();

  return (
    <PageShell
      title="Platform"
      moduleLabel="10"
      icon={<Server className="h-5 w-5" />}
      description="Nest API liveness (`/api/v1/health`), the admin cron lock config, and TypeORM migration status."
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="API health"
          value={health.ok ? "OK" : "FAIL"}
          accent={health.ok ? "var(--chart-1)" : "var(--chart-5)"}
          hint={health.httpStatus ? `HTTP ${health.httpStatus}` : health.error}
        />
        <StatCard
          label="Cron lock Redis"
          value={cronRedis ? "Configured" : "Not configured"}
          accent={cronRedis ? "var(--chart-1)" : "var(--chart-4)"}
          hint={
            cronRedis ? "Admin REDIS_URL set" : "Cron runs fail-open (batch claims still dedupe)"
          }
        />
        <StatCard
          label="Applied migrations"
          value={migrations ? formatNumber(migrations.applied) : "—"}
          hint={
            migrations?.latestAt
              ? `Latest ${formatDate(migrations.latestAt)}`
              : "migrations table unavailable"
          }
        />
      </div>

      <SectionCard
        title="API liveness"
        description="The API health endpoint only reports liveness; Redis / dependency detail is not exposed publicly."
        action={
          <Badge variant={health.ok ? "brand" : "danger"} dot>
            {health.ok ? "Healthy" : "Unhealthy"}
          </Badge>
        }
      >
        <DescriptionList
          items={[
            { term: "Status", description: health.status ?? "—" },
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
    </PageShell>
  );
}
