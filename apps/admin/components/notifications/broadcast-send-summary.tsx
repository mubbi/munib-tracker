import type { AdminBroadcastFilters } from "@munib-tracker/shared";
import { adminBroadcastCategoryLabel } from "@munib-tracker/shared";
import type { ReactNode } from "react";
import {
  estimateImmediateBroadcastDuration,
  USER_LOCAL_SPREAD_LABEL,
} from "@/lib/notifications/broadcastEstimate";
import { formatBroadcastFilterSummary } from "@/lib/notifications/broadcastFilterUtils";
import { BROADCAST_SCHEDULE_LABELS } from "@/lib/notifications/broadcastHistory";
import { formatNumber } from "@/lib/utils";

const SCHEDULE_LABELS: Record<string, string> = BROADCAST_SCHEDULE_LABELS;

export type BroadcastSendSummaryProps = {
  totalUsers: number;
  /** Recipients with at least one push token matching the filters (null = unknown). */
  pushReachableUsers?: number | null;
  title: string;
  body: string;
  subtitle?: string;
  category: string;
  sendInApp: boolean;
  sendPush: boolean;
  scheduleMode: string;
  scheduleDate?: string;
  scheduleTime?: string;
  linkType: string;
  /** Where a tap goes — internal screen path or the external URL. */
  tapAction?: string;
  filters: AdminBroadcastFilters;
  activeFilterCount: number;
};

function deliveryChannels(sendInApp: boolean, sendPush: boolean): string {
  const parts: string[] = [];
  if (sendInApp) parts.push("In-app");
  if (sendPush) parts.push("Push");
  return parts.length > 0 ? parts.join(" + ") : "None";
}

function scheduleDetail(
  scheduleMode: string,
  scheduleDate?: string,
  scheduleTime?: string,
): string | null {
  if (scheduleMode === "immediate") return null;
  if (!scheduleDate || !scheduleTime) return "Date/time required";
  const when = `${scheduleDate} ${scheduleTime}`;
  if (scheduleMode === "fixed_utc") {
    const local = utcWallClockInBrowserZone(scheduleDate, scheduleTime);
    return local ? `${when} UTC (${local} your time)` : `${when} UTC`;
  }
  // Users without a reported zone (older app builds) fall back to UTC.
  return `${when} in each user's time zone (UTC for older app versions)`;
}

/** "Dec 24, 2:00 PM" in the admin's own zone for a `YYYY-MM-DD` + `HH:MM` UTC pair. */
function utcWallClockInBrowserZone(date: string, time: string): string | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const instant = new Date(
    Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])),
  );
  if (!Number.isFinite(instant.getTime())) return null;
  return instant.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function SummaryItem({ label, value, full }: { label: string; value: ReactNode; full?: boolean }) {
  return (
    <div className={full ? "col-span-2" : undefined}>
      <dt className="text-[10px] font-medium uppercase tracking-wide text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-xs font-medium text-fg">{value}</dd>
    </div>
  );
}

export function BroadcastSendSummary({
  totalUsers,
  pushReachableUsers = null,
  title,
  body,
  subtitle,
  category,
  sendInApp,
  sendPush,
  scheduleMode,
  scheduleDate,
  scheduleTime,
  linkType,
  tapAction,
  filters,
  activeFilterCount,
}: BroadcastSendSummaryProps) {
  const estimate =
    scheduleMode === "immediate" ? estimateImmediateBroadcastDuration(totalUsers) : null;
  const scheduleInfo = scheduleDetail(scheduleMode, scheduleDate, scheduleTime);
  const filterLines = formatBroadcastFilterSummary(filters);

  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-line bg-surface-muted/20 p-3">
      <SummaryItem
        label="Recipients"
        value={
          <>
            {formatNumber(totalUsers)} users
            {sendPush && pushReachableUsers != null ? (
              <span className="mt-0.5 block text-[10px] font-normal text-fg-subtle">
                {formatNumber(pushReachableUsers)} reachable by push
                {sendInApp ? " · everyone gets the in-app inbox" : ""}
              </span>
            ) : null}
          </>
        }
      />
      <SummaryItem label="Delivery" value={deliveryChannels(sendInApp, sendPush)} />
      <SummaryItem label="Category" value={adminBroadcastCategoryLabel(category)} />
      <SummaryItem
        label="Schedule"
        value={
          <>
            {SCHEDULE_LABELS[scheduleMode] ?? scheduleMode}
            {scheduleInfo ? (
              <span className="mt-0.5 block text-[10px] font-normal text-fg-subtle">
                {scheduleInfo}
              </span>
            ) : null}
          </>
        }
      />
      {scheduleMode === "immediate" && estimate && estimate.batchCount > 0 ? (
        <SummaryItem label="Est. duration" value={estimate.label} />
      ) : null}
      {scheduleMode === "user_local" ? (
        <SummaryItem label="Delivery spread" value={USER_LOCAL_SPREAD_LABEL} />
      ) : null}
      {linkType !== "none" ? (
        <SummaryItem
          label="Tap action"
          full
          value={
            <span className="break-all">
              {linkType === "external" ? "Opens URL: " : "Opens screen: "}
              <span className="font-mono text-[11px]">{tapAction ?? linkType}</span>
            </span>
          }
        />
      ) : null}
      <SummaryItem
        label="Message"
        full
        value={
          <span className="block space-y-0.5 font-normal">
            <span className="block font-medium">{title}</span>
            {subtitle ? <span className="block text-fg-muted">{subtitle}</span> : null}
            <span className="line-clamp-2 text-fg-subtle">{body}</span>
          </span>
        }
      />
      <SummaryItem
        label="Targeting"
        full
        value={
          activeFilterCount > 0 ? (
            <ul className="space-y-0.5 font-normal text-fg-muted">
              {filterLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            "All linked users"
          )
        }
      />
    </dl>
  );
}
