export const dynamic = "force-dynamic";

import { CloudOff } from "lucide-react";
import { notFound } from "next/navigation";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { DescriptionList } from "@/components/ui/description-list";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { humanizeEnum } from "@/lib/display";
import { canViewUserData } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identityViewEvent } from "@/lib/pii-audit-core";
import { getOssContentFailureById, getOssFailuresForKey } from "@/lib/queries/oss-content-failures";
import { hrefWithParams } from "@/lib/support-inbox";
import { formatDate, formatNumber, safeExternalHref } from "@/lib/utils";

type OssFailureDetailProps = {
  params: Promise<{ id: string }>;
};

export default async function OssFailureDetailPage({ params }: OssFailureDetailProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/oss-failures");
  const { id } = await params;
  const row = await getOssContentFailureById(id);
  if (!row) notFound();
  await auditPersonalDataAccess(
    session,
    identityViewEvent(
      session.role,
      { action: "view_oss_failure", targetType: "oss_failure", targetId: row.id },
      { hasIdentity: Boolean(row.userId) },
    ),
  );
  const sourceHref = safeExternalHref(row.sourceUrl);
  const sameKey = await getOssFailuresForKey(row.contentKey, row.id);

  return (
    <PageShell
      title={`Failure ${row.id.slice(0, 8)}…`}
      moduleLabel="13"
      icon={<CloudOff className="h-5 w-5" />}
      description="Full identifying metadata for a failed on-demand OSS download."
      actions={
        <AdminLink href="/oss-failures" className="text-sm">
          ← All failures
        </AdminLink>
      }
    >
      <SectionCard title="Details">
        <DescriptionList
          items={[
            { term: "Kind", description: <Badge>{humanizeEnum(row.contentKind)}</Badge> },
            {
              term: "Content key",
              description: <span className="font-mono text-xs">{row.contentKey}</span>,
            },
            { term: "Error", description: humanizeEnum(row.errorCode) },
            {
              term: "HTTP status",
              description: row.httpStatus != null ? String(row.httpStatus) : "—",
            },
            { term: "Message", description: row.errorMessage },
            {
              term: "Source provider",
              description: <span className="font-mono text-xs">{row.sourceProvider}</span>,
            },
            {
              term: "Source URL",
              // Client-reported value: only http(s) becomes a link (no javascript:/data:).
              description: sourceHref ? (
                <a
                  href={sourceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-mono text-xs text-accent underline-offset-2 hover:underline"
                >
                  {row.sourceUrl}
                </a>
              ) : (
                <span className="break-all font-mono text-xs">{row.sourceUrl}</span>
              ),
            },
            {
              term: "User",
              description: canViewUserData(session.role) ? (
                <AdminLink href={`/users/${row.userId}`} className="font-mono text-xs">
                  {row.userEmail ?? row.userId}
                </AdminLink>
              ) : (
                <span className="text-xs text-fg-faint">hidden</span>
              ),
            },
            { term: "Platform", description: `${row.platform} · ${row.appVersion}` },
            { term: "UI locale", description: row.locale ?? "—" },
            { term: "Translation locale", description: row.translationLocale ?? "—" },
            { term: "Reported", description: formatDate(row.createdAt) },
            {
              term: "Content meta",
              description: (
                <pre className="max-h-80 overflow-auto rounded-md bg-canvas-muted p-2 text-xs">
                  {JSON.stringify(row.contentMeta, null, 2)}
                </pre>
              ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Other failures for this content"
        description={
          sameKey.total > 0
            ? `${formatNumber(sameKey.total)} other report${sameKey.total === 1 ? "" : "s"} from ${formatNumber(sameKey.affectedUsers)} user${sameKey.affectedUsers === 1 ? "" : "s"} — newest 10 below.`
            : "No other reports for this content key — likely device- or network-specific."
        }
        action={
          sameKey.total > 0 ? (
            <AdminLink
              href={hrefWithParams("/oss-failures", { key: row.contentKey })}
              className="text-sm"
            >
              View all →
            </AdminLink>
          ) : null
        }
      >
        <DataTable
          rows={sameKey.rows}
          rowKey={(r) => r.id}
          emptyMessage="No other failures"
          columns={[
            {
              key: "error",
              header: "Error",
              render: (r) => (
                <AdminLink href={`/oss-failures/${r.id}`}>
                  {humanizeEnum(r.errorCode)}
                  {r.httpStatus != null ? ` · ${r.httpStatus}` : ""}
                </AdminLink>
              ),
            },
            {
              key: "provider",
              header: "Provider",
              render: (r) => <span className="font-mono text-xs">{r.sourceProvider}</span>,
            },
            {
              key: "platform",
              header: "Platform",
              render: (r) => (
                <span className="font-mono text-xs text-fg-subtle">
                  {r.platform} · {r.appVersion}
                </span>
              ),
            },
            { key: "created", header: "Reported", render: (r) => formatDate(r.createdAt) },
          ]}
        />
      </SectionCard>
    </PageShell>
  );
}
