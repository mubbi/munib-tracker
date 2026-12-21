import { adminBroadcastCategoryLabel, adminBroadcastStatusLabel } from "@munib-tracker/shared";
import { BroadcastRowActions } from "@/components/notifications/broadcast-row-actions";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/shell";
import { formatBroadcastFilterSummary } from "@/lib/notifications/broadcastFilterUtils";
import {
  broadcastRowActionState,
  broadcastShortfall,
  formatBroadcastSchedule,
  isBroadcastStalled,
  percentOf,
} from "@/lib/notifications/broadcastHistory";
import type { AdminBroadcastRow } from "@/lib/queries/broadcasts";
import { formatDate, formatNumber } from "@/lib/utils";

const STATUS_STYLES: Record<string, string> = {
  completed: "bg-success-bg text-success ring-success-line/40",
  processing: "bg-brand-600/10 text-brand-600 ring-brand-500/20 dark:text-brand-300",
  scheduled: "bg-surface-muted text-fg ring-line/50",
  pending: "bg-surface-muted text-fg-subtle ring-line/50",
  failed: "bg-danger-bg text-danger ring-danger-line/40",
  cancelled: "bg-surface-muted text-fg-subtle ring-line/50",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${STATUS_STYLES[status] ?? STATUS_STYLES.pending}`}
    >
      {adminBroadcastStatusLabel(status)}
    </span>
  );
}

function rate(part: number, whole: number): string {
  const pct = percentOf(part, whole);
  return pct == null ? "" : ` (${pct}%)`;
}

type BroadcastHistoryTableProps = {
  broadcasts: AdminBroadcastRow[];
  /** Show Cancel / Resume / Process now / Duplicate (roles that can send broadcasts). */
  canManage: boolean;
  /** Render time — stalled / due checks. */
  now: Date;
  emptyMessage?: string;
};

export function BroadcastHistoryTable({
  broadcasts,
  canManage,
  now,
  emptyMessage = "No broadcasts yet — create one from New broadcast.",
}: BroadcastHistoryTableProps) {
  return (
    <DataTable
      rows={broadcasts}
      rowKey={(r) => String(r.id)}
      emptyMessage={emptyMessage}
      columns={[
        { key: "id", header: "ID", render: (r) => r.id },
        {
          key: "title",
          className: "whitespace-normal",
          header: "Notification",
          render: (r) => (
            <div className="min-w-[10rem] max-w-xs">
              <p className="truncate font-medium text-fg" title={r.title}>
                {r.title}
              </p>
              {r.subtitle ? <p className="truncate text-xs text-fg-subtle">{r.subtitle}</p> : null}
              <p className="line-clamp-2 text-xs text-fg-subtle" title={r.body}>
                {r.body}
              </p>
            </div>
          ),
        },
        {
          key: "category",
          header: "Category",
          render: (r) => adminBroadcastCategoryLabel(r.category),
        },
        {
          key: "status",
          className: "whitespace-normal",
          header: "Status",
          render: (r) => {
            const shortfall = broadcastShortfall(r);
            return (
              <div className="flex max-w-[16rem] flex-col items-start gap-1">
                <div className="flex flex-wrap gap-1">
                  <StatusBadge status={r.status} />
                  {isBroadcastStalled(r, now) ? (
                    <Badge variant="warning">Stalled — Process now</Badge>
                  ) : null}
                </div>
                {shortfall > 0 ? (
                  <p className="text-xs text-warning">
                    {formatNumber(shortfall)} user{shortfall === 1 ? "" : "s"} not reached
                  </p>
                ) : null}
                {r.errorMessage ? (
                  <p className="line-clamp-3 text-xs text-fg-subtle" title={r.errorMessage}>
                    {r.errorMessage}
                  </p>
                ) : null}
              </div>
            );
          },
        },
        {
          key: "schedule",
          header: "Schedule",
          render: (r) => {
            const schedule = formatBroadcastSchedule(r);
            return (
              <div className="text-sm text-fg-muted">
                <p>{schedule.label}</p>
                {schedule.detail ? (
                  <p className="whitespace-nowrap text-xs text-fg-subtle">{schedule.detail}</p>
                ) : null}
              </div>
            );
          },
        },
        {
          key: "reach",
          header: "Delivered",
          render: (r) => {
            const pushSent = r.pushExpoSent + r.pushWebSent;
            return (
              <div className="text-sm tabular-nums">
                <p>
                  {formatNumber(r.usersProcessed)} / {formatNumber(r.totalUsers ?? 0)} users
                </p>
                <p className="text-xs text-fg-subtle">
                  {r.sendInApp ? `${formatNumber(r.inAppSent)} in-app` : "No in-app"} ·{" "}
                  {r.sendPush ? `${formatNumber(pushSent)} push` : "no push"}
                </p>
                {r.pushFailed > 0 ? (
                  <p className="text-xs text-danger">{formatNumber(r.pushFailed)} push failed</p>
                ) : null}
              </div>
            );
          },
        },
        {
          key: "engagement",
          header: "Engagement",
          render: (r) =>
            r.sendInApp ? (
              <div className="text-sm tabular-nums text-fg-muted">
                <p>
                  {formatNumber(r.openedCount)} opened{rate(r.openedCount, r.inAppSent)}
                </p>
                <p className="text-xs text-fg-subtle">
                  {formatNumber(r.clickedCount)} clicked{rate(r.clickedCount, r.inAppSent)}
                </p>
              </div>
            ) : (
              <span className="text-xs text-fg-subtle" title="Opens are tracked via inbox rows">
                Not tracked (push only)
              </span>
            ),
        },
        {
          key: "filters",
          className: "whitespace-normal",
          header: "Audience",
          render: (r) => {
            const summary = formatBroadcastFilterSummary(r.filters ?? {});
            if (summary.length === 0) {
              return <span className="text-fg-subtle">All linked users</span>;
            }
            return (
              <ul className="min-w-[9rem] space-y-0.5 text-xs text-fg-muted">
                {summary.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            );
          },
        },
        {
          key: "created",
          header: "Created",
          render: (r) => (
            <div className="whitespace-nowrap text-sm">
              <p>{formatDate(r.createdAt)}</p>
              <p className="text-xs text-fg-subtle">{r.createdByEmail}</p>
            </div>
          ),
        },
        ...(canManage
          ? [
              {
                key: "actions",
                header: "",
                render: (r: AdminBroadcastRow) => (
                  <div className="flex flex-col items-start gap-2">
                    <BroadcastRowActions
                      broadcastId={r.id}
                      totalUsers={r.totalUsers}
                      actions={broadcastRowActionState(r, now)}
                    />
                    <AdminLink href={`/notifications/new?from=${r.id}`} className="text-xs">
                      Duplicate
                    </AdminLink>
                  </div>
                ),
              },
            ]
          : []),
      ]}
    />
  );
}
