export const dynamic = "force-dynamic";

import { ImageIcon } from "lucide-react";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { DataTable, PageShell, StatCard } from "@/components/ui/shell";
import { withNoticeParam } from "@/lib/action-notices";
import { deleteUserMedia } from "@/lib/actions/reports";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { cleanParam, filterParamsForPagination } from "@/lib/filters";
import { runFormAction } from "@/lib/form-action";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { canPerformSupportActions, canViewUserData } from "@/lib/permissions";
import { getUserMediaTotals, listUserMedia } from "@/lib/queries/media";
import { isUuid } from "@/lib/query-conditions";
import { formatBytes, formatDate, formatNumber, maskEmail } from "@/lib/utils";

type MediaPageProps = {
  searchParams: Promise<{
    page?: string;
    userId?: string;
    error?: string;
    done?: string;
  }>;
};

export default async function MediaPage({ searchParams }: MediaPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/media");
  const params = await searchParams;
  const page = parsePage(params.page);
  // Identity (user ids, emails, storage paths that embed them) is support + super_admin only.
  const showIdentity = canViewUserData(session.role);
  const userIdParam = cleanParam(params.userId);
  const userId = showIdentity && userIdParam && isUuid(userIdParam) ? userIdParam : undefined;
  const filters = { userId };
  const [rows, totals] = await Promise.all([
    listUserMedia(PAGE_SIZE + 1, pageOffset(page), filters),
    getUserMediaTotals(filters),
  ]);
  const { rows: media, hasNext } = takePage(rows, PAGE_SIZE);
  const canAct = canPerformSupportActions(session.role);
  const listParams = filterParamsForPagination({ userId });
  const returnPath = `/media?${new URLSearchParams({
    ...(userId ? { userId } : {}),
    ...(page > 1 ? { page: String(page) } : {}),
  }).toString()}`.replace(/\?$/, "");

  return (
    <PageShell
      title="User media"
      moduleLabel="7"
      icon={<ImageIcon className="h-5 w-5" />}
      description="Private custom-adhkar images uploaded by users."
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      {canAct ? (
        <Alert variant="info" className="mb-4">
          Delete removes the database row only — the stored file stays in Cloudinary (or the API's
          upload folder). Its storage path is shown per row and recorded in the audit log, so remove
          the file there afterwards.
        </Alert>
      ) : (
        <Alert variant="info" className="mb-4">
          You can review media volume here. Takedowns need the support or super_admin role.
        </Alert>
      )}

      {showIdentity ? (
        <FilterBar action="/media" active={Boolean(userId)} applyLabel="Apply">
          <FilterField label="User ID">
            <Input
              name="userId"
              defaultValue={userId ?? ""}
              placeholder="UUID"
              className={FILTER_CONTROL_CLASS}
              aria-label="User ID"
            />
          </FilterField>
        </FilterBar>
      ) : null}
      {userIdParam && !userId && showIdentity ? (
        <Alert variant="warning" className="mb-4">
          That user ID isn't a valid UUID — showing all media.
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label={userId ? "Media for this user" : "Total media"}
          value={formatNumber(totals.count)}
        />
        <StatCard label="Total size" value={formatBytes(totals.bytes)} />
      </div>
      <DataTable
        rows={media}
        rowKey={(m) => m.id}
        emptyMessage={userId ? "No media for this user" : "No user media"}
        columns={[
          {
            key: "user",
            header: "User",
            render: (m) =>
              showIdentity ? (
                <AdminLink href={`/users/${m.userId}`} className="text-sm">
                  {m.userEmail ? maskEmail(m.userEmail) : m.userId.slice(0, 8)}
                </AdminLink>
              ) : (
                <span className="text-xs text-fg-faint">hidden</span>
              ),
          },
          { key: "file", header: "Filename", render: (m) => m.filename },
          { key: "mime", header: "Type", render: (m) => m.mimeType },
          { key: "size", header: "Size", render: (m) => formatBytes(m.sizeBytes) },
          { key: "created", header: "Created", render: (m) => formatDate(m.createdAt) },
          ...(showIdentity
            ? [
                {
                  key: "storage",
                  header: "Storage path",
                  render: (m: (typeof media)[number]) => (
                    <span className="block max-w-[18rem] select-all break-all font-mono text-xs text-fg-muted">
                      {m.storagePath}
                    </span>
                  ),
                },
              ]
            : []),
          {
            key: "actions",
            header: "",
            render: (m) =>
              canAct ? (
                <form
                  action={async () => {
                    "use server";
                    // Re-resolve the session at call time (no replayable render-time context).
                    await runFormAction(
                      returnPath,
                      async () => deleteUserMedia(await getActionContext(), m.id),
                      { success: withNoticeParam(returnPath, "media_deleted") },
                    );
                  }}
                >
                  <ConfirmSubmit
                    className="text-xs text-danger"
                    title="Delete media"
                    tone="danger"
                    message={`Delete "${m.filename}"? The database row is removed; the stored file must be cleaned up separately (path: ${m.storagePath}).`}
                    confirmLabel="Delete"
                    pendingLabel="Deleting…"
                  >
                    Delete
                  </ConfirmSubmit>
                </form>
              ) : null,
          },
        ]}
      />
      <Pagination page={page} hasNext={hasNext} basePath="/media" params={listParams} />
    </PageShell>
  );
}
