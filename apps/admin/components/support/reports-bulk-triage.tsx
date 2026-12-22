import { CONTENT_REPORT_STATUSES } from "@munib-tracker/shared/types/content-report";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Select, Textarea } from "@/components/ui/input";
import { humanizeEnum } from "@/lib/display";
import { BULK_TRIAGE_MAX } from "@/lib/report-insights";
import { formatNumber } from "@/lib/utils";

type BulkTriageFormProps = {
  /** Inline server action (wraps `bulkTriageContentReports`). */
  action: (formData: FormData) => Promise<void>;
  /** `<kind>:<contentId>` of the content. */
  contentKey: string;
  /** Human label of the content, for the confirm dialog. */
  contentLabel: string;
  /** Open reports about it right now (the action re-counts under a lock). */
  openCount: number;
};

/**
 * Set every open report about one piece of content to a status (with an
 * optional shared note) — for a hotspot where many people reported the same
 * mistake. The confirm dialog names how many reports change.
 */
export function BulkTriageForm({
  action,
  contentKey,
  contentLabel,
  openCount,
}: BulkTriageFormProps) {
  const affected = Math.min(openCount, BULK_TRIAGE_MAX);
  const noun = affected === 1 ? "report" : "reports";
  return (
    <form action={action} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <input type="hidden" name="contentKey" value={contentKey} />
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Select is a native <select> via component */}
      <label className="text-sm">
        Set status
        <Select name="status" defaultValue="completed" className="mt-1 w-full sm:w-44">
          {CONTENT_REPORT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanizeEnum(s)}
            </option>
          ))}
        </Select>
      </label>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Textarea is a native <textarea> via component */}
      <label className="min-w-0 flex-1 text-sm">
        Note to add to each (optional)
        <Textarea
          name="note"
          rows={1}
          maxLength={500}
          placeholder="e.g. Fixed in data build 2026-12"
          className="mt-1 w-full"
        />
      </label>
      <ConfirmSubmit
        variant="secondary"
        size="sm"
        title="Update reports in bulk"
        confirmLabel={`Update ${formatNumber(affected)} ${noun}`}
        pendingLabel="Updating…"
        message={
          <>
            Change all {formatNumber(affected)} open {noun} about <strong>{contentLabel}</strong> to
            the selected status?
            {openCount > BULK_TRIAGE_MAX
              ? ` Only the oldest ${formatNumber(BULK_TRIAGE_MAX)} change per run.`
              : null}{" "}
            Each report gets its own audit entry.
          </>
        }
      >
        Update {formatNumber(affected)} open {noun}
      </ConfirmSubmit>
    </form>
  );
}
