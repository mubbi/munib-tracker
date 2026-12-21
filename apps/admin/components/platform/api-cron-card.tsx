import { Badge } from "@/components/ui/badge";
import { DataTable, SectionCard } from "@/components/ui/shell";
import {
  API_CRON_STATE_LABELS,
  type ApiCronJobHealth,
  type ApiCronState,
  formatStaleAfter,
} from "@/lib/api-cron-health";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const STATE_VARIANT: Record<ApiCronState, "brand" | "danger" | "warning" | "muted"> = {
  ok: "brand",
  error: "danger",
  stale: "warning",
  never: "muted",
};

/**
 * The API's own crons (D86): one row per job from `cron_runs` (`api:*`).
 * `jobs` null = the query failed (shown as unavailable, the page keeps rendering).
 */
export function ApiCronCard({ jobs }: { jobs: ApiCronJobHealth[] | null }) {
  const unhealthy = jobs?.filter((j) => j.state === "error" || j.state === "stale").length ?? 0;
  return (
    <SectionCard
      title="API cron jobs"
      description="Runs logged by the API: the two dispatch ticks and the jobs inside the surface-push tick (each throttled, so only ticks where it ran are logged). “No runs logged” means the API isn't deployed with run logging yet, or the job never ran."
      action={
        jobs ? (
          <Badge variant={unhealthy > 0 ? "warning" : "brand"} dot>
            {unhealthy > 0 ? `${unhealthy} need attention` : "No failures"}
          </Badge>
        ) : (
          <Badge variant="muted">Unavailable</Badge>
        )
      }
    >
      {jobs ? (
        <DataTable
          rows={jobs}
          rowKey={(j) => j.id}
          columns={[
            {
              key: "job",
              header: "Job",
              render: (j) => (
                <div>
                  <span className="font-medium text-fg">{j.label}</span>
                  <p className="font-mono text-xs text-fg-subtle">{j.id}</p>
                </div>
              ),
            },
            {
              key: "state",
              header: "State",
              render: (j) => (
                <Badge variant={STATE_VARIANT[j.state]} dot>
                  {API_CRON_STATE_LABELS[j.state]}
                </Badge>
              ),
            },
            {
              key: "last",
              header: "Last run",
              render: (j) =>
                j.latest ? (
                  <span title={formatDate(j.latest.startedAt)}>
                    {formatRelativeTime(j.latest.startedAt)}
                    {j.latest.durationMs != null
                      ? ` · ${formatNumber(j.latest.durationMs)} ms`
                      : ""}
                  </span>
                ) : (
                  "—"
                ),
            },
            {
              key: "stale",
              header: "Stale after",
              render: (j) => formatStaleAfter(j.staleAfterMinutes),
            },
            {
              key: "error",
              header: "Last error",
              className: "max-w-sm",
              render: (j) =>
                j.lastError ? (
                  <span className="break-words text-xs">
                    <span className="text-fg-subtle">
                      {formatRelativeTime(j.lastError.startedAt)}:{" "}
                    </span>
                    <span className="text-danger">
                      {j.lastError.errorMessage ?? j.lastError.status}
                    </span>
                  </span>
                ) : (
                  "—"
                ),
            },
          ]}
        />
      ) : (
        <p className="text-sm text-fg-subtle">Couldn't read cron_runs.</p>
      )}
    </SectionCard>
  );
}
