export const dynamic = "force-dynamic";

import {
  ADMIN_BROADCAST_CATEGORIES,
  ADMIN_BROADCAST_SCHEDULE_MODES,
  ADMIN_BROADCAST_STATUSES,
  adminBroadcastCategoryLabel,
  adminBroadcastStatusLabel,
} from "@munib-tracker/shared/admin-broadcasts";
import { Bell } from "lucide-react";
import { BroadcastHistoryTable } from "@/components/notifications/broadcast-history-table";
import { NotificationsTabNav } from "@/components/notifications/notifications-tab-nav";
import { Alert } from "@/components/ui/alert";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { PageShell, SectionCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { filterParamsForPagination } from "@/lib/filters";
import {
  BROADCAST_SCHEDULE_LABELS,
  parseBroadcastHistoryFilters,
} from "@/lib/notifications/broadcastHistory";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { canSendBroadcasts } from "@/lib/permissions";
import { getBroadcastCronHealth, listAdminBroadcasts } from "@/lib/queries/broadcasts";

type BroadcastsPageProps = {
  searchParams: Promise<{
    page?: string;
    status?: string;
    mode?: string;
    category?: string;
    q?: string;
  }>;
};

export default async function NotificationsBroadcastsPage({ searchParams }: BroadcastsPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/notifications");
  const params = await searchParams;
  const page = parsePage(params.page);
  const filters = parseBroadcastHistoryFilters(params);
  const filterActive = Boolean(
    filters.status || filters.scheduleMode || filters.category || filters.q,
  );

  const [history, cron] = await Promise.all([
    listAdminBroadcasts(PAGE_SIZE + 1, pageOffset(page), filters),
    getBroadcastCronHealth(),
  ]);
  const { rows: broadcasts, hasNext } = takePage(history);
  const canBroadcast = canSendBroadcasts(session.role);
  const now = new Date();

  return (
    <PageShell
      title="Broadcast history"
      moduleLabel="6"
      icon={<Bell className="h-5 w-5" />}
      description="Admin-initiated in-app and push broadcasts with delivery and engagement stats."
    >
      <NotificationsTabNav activeId="broadcasts" showNewTab={canBroadcast} />

      {!canBroadcast ? (
        <Alert variant="info">
          Broadcast sending requires the super_admin, ops, or content role. You can view history
          below.
        </Alert>
      ) : null}

      {cron.problem ? (
        <Alert variant="warning" title="Scheduled sends need the cron">
          {cron.problem} Immediate sends still finish while this tab drives them — use{" "}
          <strong>Process now</strong> on a stalled row.
        </Alert>
      ) : null}

      <FilterBar action="/notifications/broadcasts" active={filterActive} applyLabel="Apply">
        <FilterField label="Title">
          <Input
            name="q"
            defaultValue={filters.q ?? ""}
            placeholder="Search titles"
            className={FILTER_CONTROL_CLASS}
          />
        </FilterField>
        <FilterField label="Status">
          <Select
            name="status"
            defaultValue={filters.status ?? ""}
            className={FILTER_CONTROL_CLASS}
          >
            <option value="">Any</option>
            {ADMIN_BROADCAST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {adminBroadcastStatusLabel(s)}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Schedule">
          <Select
            name="mode"
            defaultValue={filters.scheduleMode ?? ""}
            className={FILTER_CONTROL_CLASS}
          >
            <option value="">Any</option>
            {ADMIN_BROADCAST_SCHEDULE_MODES.map((m) => (
              <option key={m} value={m}>
                {BROADCAST_SCHEDULE_LABELS[m]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Category">
          <Select
            name="category"
            defaultValue={filters.category ?? ""}
            className={FILTER_CONTROL_CLASS}
          >
            <option value="">Any</option>
            {ADMIN_BROADCAST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {adminBroadcastCategoryLabel(c)}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <SectionCard
        title={filterActive ? "Matching broadcasts" : "All broadcasts"}
        description="Newest first. Opens and clicks come from in-app inbox rows; times are UTC."
      >
        <BroadcastHistoryTable
          broadcasts={broadcasts}
          canManage={canBroadcast}
          now={now}
          emptyMessage={
            filterActive
              ? "No broadcasts match these filters."
              : "No broadcasts yet — create one from New broadcast."
          }
        />
        <Pagination
          page={page}
          hasNext={hasNext}
          basePath="/notifications/broadcasts"
          params={filterParamsForPagination({
            status: params.status,
            mode: params.mode,
            category: params.category,
            q: params.q,
          })}
        />
      </SectionCard>
    </PageShell>
  );
}
