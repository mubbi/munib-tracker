import { Badge } from "@/components/ui/badge";
import { DataTable, SectionCard } from "@/components/ui/shell";
import { humanizeEnum } from "@/lib/display";
import type { UserDiagnostics } from "@/lib/queries/users";
import { redactDeliveryError, SYNC_GROUP_LABELS, summarizeSync } from "@/lib/user-diagnostics";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

function When({ at }: { at: Date | null }) {
  if (!at) return <>—</>;
  return (
    <time dateTime={at.toISOString()} title={formatDate(at)}>
      {formatRelativeTime(at)}
    </time>
  );
}

const PIPELINE_LABELS = {
  live_activity: "Live Activity (iOS)",
  surface: "Surface push",
} as const;

/**
 * Support diagnostics: what this account syncs (counts per entity — never the
 * data), its native-surface registrations, and the latest delivery failure per
 * pipeline (error text redacted: no tokens, ids folded).
 */
export function UserDiagnosticsCard({
  diagnostics,
  now = new Date(),
}: {
  diagnostics: UserDiagnostics;
  now?: Date;
}) {
  const sync = summarizeSync(diagnostics.sync);
  return (
    <SectionCard
      title="Diagnostics"
      description="Cloud sync by data type (counts only — record contents and the encrypted vault are never shown), Live Activity / surface-push registrations, and the latest delivery failures."
    >
      <div className="space-y-6">
        <div>
          <p className="mb-2 text-sm text-fg-muted">
            {formatNumber(sync.liveRecords)} live and {formatNumber(sync.deletedRecords)} deleted
            records across {formatNumber(sync.entities)} data types · last sync{" "}
            <When at={sync.lastServerUpdateAt} /> (server time)
            {diagnostics.resetAt ? (
              <>
                {" "}
                · app data reset <When at={diagnostics.resetAt} />
              </>
            ) : null}
            .
          </p>
          <DataTable
            rows={sync.rows}
            rowKey={(r) => r.entity}
            emptyMessage="Nothing synced — guests and signed-out devices keep data on the device"
            columns={[
              { key: "entity", header: "Data type", render: (r) => <code>{r.entity}</code> },
              {
                key: "group",
                header: "Kind",
                render: (r) => (
                  <Badge variant={r.group === "vault" ? "info" : "muted"}>
                    {SYNC_GROUP_LABELS[r.group]}
                  </Badge>
                ),
              },
              { key: "live", header: "Live", render: (r) => formatNumber(r.live) },
              { key: "deleted", header: "Deleted", render: (r) => formatNumber(r.deleted) },
              {
                key: "last",
                header: "Last synced",
                render: (r) => <When at={r.lastServerUpdateAt} />,
              },
            ]}
          />
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-fg">Native surfaces</h3>
          <DataTable
            rows={diagnostics.registrations}
            rowKey={(r) => `${r.kind}-${r.label}-${r.createdAt?.toISOString() ?? ""}-${r.status}`}
            emptyMessage="No Live Activity or surface-push registrations"
            columns={[
              { key: "kind", header: "Pipeline", render: (r) => PIPELINE_LABELS[r.kind] },
              { key: "label", header: "Env / channel", render: (r) => humanizeEnum(r.label) },
              {
                key: "status",
                header: "Status",
                render: (r) => {
                  const expired = r.expiresAt != null && r.expiresAt <= now;
                  return (
                    <Badge variant={r.status === "active" && !expired ? "brand" : "muted"}>
                      {expired && r.status === "active" ? "expired" : humanizeEnum(r.status)}
                    </Badge>
                  );
                },
              },
              { key: "created", header: "Registered", render: (r) => <When at={r.createdAt} /> },
              { key: "push", header: "Last push", render: (r) => <When at={r.lastPushAt} /> },
              {
                key: "expires",
                header: "Expires",
                render: (r) => (r.expiresAt ? formatDate(r.expiresAt) : "—"),
              },
            ]}
          />
        </div>

        {diagnostics.failures.length > 0 ? (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-fg">Latest delivery failures</h3>
            <DataTable
              rows={diagnostics.failures}
              rowKey={(f) => f.pipeline}
              columns={[
                { key: "pipeline", header: "Pipeline", render: (f) => PIPELINE_LABELS[f.pipeline] },
                { key: "phase", header: "Phase", render: (f) => humanizeEnum(f.phase) },
                {
                  key: "error",
                  header: "Error (redacted)",
                  render: (f) => (
                    <code className="break-all text-xs">
                      {redactDeliveryError(f.lastError) ?? "—"}
                    </code>
                  ),
                },
                { key: "attempts", header: "Attempts", render: (f) => formatNumber(f.attempts) },
                { key: "at", header: "When", render: (f) => <When at={f.at} /> },
              ]}
            />
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
