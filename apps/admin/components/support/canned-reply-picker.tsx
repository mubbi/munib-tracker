import type { CannedReply } from "@munib-tracker/db/schema";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { SectionCard } from "@/components/ui/shell";
import { cannedRepliesFor } from "@/lib/support-inbox";
import { CopyButton } from "./copy-button";

/**
 * Canned replies next to a report / message: replies tagged for this context
 * first, each expandable with a copy button (managed under Playbooks).
 */
export function CannedReplyPicker({
  replies,
  tags,
}: {
  replies: CannedReply[];
  /** Tags that make a reply relevant here (e.g. ["reports"]). */
  tags: string[];
}) {
  const ordered = cannedRepliesFor(replies, tags);
  return (
    <SectionCard
      title="Canned replies"
      description="Copy a prepared response. Replies tagged for this inbox are listed first."
      action={
        <AdminLink href="/playbooks" className="text-sm">
          Manage →
        </AdminLink>
      }
    >
      {ordered.length === 0 ? (
        <p className="text-sm text-fg-subtle">
          No canned replies yet — add them under Support playbooks.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {ordered.map((reply) => (
            <li key={reply.id} className="py-2 first:pt-0 last:pb-0">
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1">
                  <span className="min-w-0">
                    <span className="font-medium text-fg">{reply.title}</span>
                    <span className="ml-2 font-mono text-xs text-fg-subtle">{reply.slug}</span>
                  </span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">
                    {(reply.tags ?? []).slice(0, 3).map((tag) => (
                      <Badge key={tag} variant="muted">
                        {tag}
                      </Badge>
                    ))}
                  </span>
                </summary>
                <div className="mt-2 space-y-2">
                  <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface-muted/40 p-3 text-sm text-fg">
                    {reply.body}
                  </p>
                  <CopyButton text={reply.body} label="Copy reply" />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
