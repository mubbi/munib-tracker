import { Badge } from "@/components/ui/badge";
import { DataTable, SectionCard } from "@/components/ui/shell";
import { APP_VERSION_PLATFORM_LABELS } from "@/lib/app-versions";
import { ACTIVE_DEVICE_DAYS, type PlatformInstalls, topVersions } from "@/lib/installed-versions";
import { formatDate, formatNumber } from "@/lib/utils";

function share(part: number, total: number): string {
  return total > 0 ? ` (${Math.round((part / total) * 100)}%)` : "";
}

/** Installed versions of active devices per platform, and what each gate catches (D82). */
export function InstalledVersionsCard({
  installs,
  unreported,
  generatedAt,
}: {
  installs: PlatformInstalls[] | null;
  unreported: number;
  generatedAt: Date | null;
}) {
  return (
    <SectionCard
      title="Installed versions"
      description={`Active devices = signed-in sessions seen in the last ${ACTIVE_DEVICE_DAYS} days. The API records the app version when a session signs in or refreshes, so sessions from before that change fill in on their next refresh.${generatedAt ? ` Updated ${formatDate(generatedAt)} (cached 5 min).` : ""}`}
      action={
        unreported > 0 ? (
          <Badge variant="muted">{formatNumber(unreported)} live sessions not reported yet</Badge>
        ) : undefined
      }
    >
      {installs ? (
        <DataTable
          rows={installs}
          rowKey={(p) => p.platform}
          columns={[
            {
              key: "platform",
              header: "Platform",
              render: (p) => (
                <span className="font-medium text-fg">
                  {APP_VERSION_PLATFORM_LABELS[p.platform]}
                </span>
              ),
            },
            { key: "devices", header: "Active devices", render: (p) => formatNumber(p.total) },
            {
              key: "versions",
              header: "Versions",
              render: (p) =>
                p.versions.length === 0 ? (
                  <span className="text-fg-faint">—</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {topVersions(p.versions).map((v) => (
                      <Badge key={v.version} variant="default">
                        <span className="font-mono">{v.version}</span> · {formatNumber(v.devices)}
                      </Badge>
                    ))}
                  </span>
                ),
            },
            {
              key: "gate",
              header: "Under the current gate",
              render: (p) =>
                p.belowHard == null ? (
                  <span className="text-xs text-fg-faint">No gate</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    <Badge variant={p.belowHard > 0 ? "danger" : "muted"} dot>
                      {formatNumber(p.belowHard)}
                      {share(p.belowHard, p.total)} blocked
                    </Badge>
                    <Badge variant={(p.belowSoft ?? 0) > p.belowHard ? "warning" : "muted"} dot>
                      {formatNumber((p.belowSoft ?? 0) - p.belowHard)} prompted every launch
                    </Badge>
                    <Badge variant="info" dot>
                      {formatNumber((p.belowLatest ?? 0) - (p.belowSoft ?? 0))} prompted once
                    </Badge>
                  </span>
                ),
            },
          ]}
        />
      ) : (
        <p className="text-sm text-fg-subtle">
          Installed versions are unavailable (the API migration adding session versions may not have
          run yet).
        </p>
      )}
    </SectionCard>
  );
}
