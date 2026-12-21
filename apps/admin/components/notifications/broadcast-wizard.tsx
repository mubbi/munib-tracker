"use client";

import type { AdminBroadcastFilters, AdminBroadcastTemplate } from "@munib-tracker/shared";
import {
  ADMIN_BROADCAST_FILTER_PRESETS,
  type AdminBroadcastFilterPreset,
  broadcastFiltersEqual,
  canonicalBroadcastFilters,
} from "@munib-tracker/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { WizardFooter, WizardStepIndicator } from "@/components/notifications/broadcast-wizard-ui";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { previewBroadcastAudience } from "@/lib/actions/broadcasts";
import type { BroadcastFilterOptions } from "@/lib/notifications/broadcastFilterOptions";
import {
  countActiveBroadcastFilters,
  formatBroadcastFilterSummary,
} from "@/lib/notifications/broadcastFilterUtils";
import {
  parseTypedAudience,
  requiresTypedConfirmation,
  typedConfirmationMatches,
} from "@/lib/notifications/broadcastSafeguards";
import { progressLabel } from "@/lib/notifications/broadcastSendLoop";
import { formatNumber } from "@/lib/utils";
import { BroadcastStepMessage } from "./broadcast-step-message";
import { BroadcastStepReview } from "./broadcast-step-review";
import { BroadcastStepTarget } from "./broadcast-step-target";
import {
  buildSendInput,
  INITIAL_STATE,
  validateWizardStep,
  WIZARD_STEPS,
  type WizardState,
} from "./broadcast-wizard-state";
import { useBroadcastSend } from "./use-broadcast-send";
import { useLeaveWarning } from "./use-leave-warning";

type BroadcastWizardProps = {
  estimatedAllUsers: number;
  /** Audience size above which the sender must type the count (ADM-17). */
  confirmThreshold: number;
  webPushConfigured: boolean;
  filterOptions: BroadcastFilterOptions;
  /** Draft copied from a past broadcast (`/notifications/new?from=<id>`). */
  initialDraft?: Partial<WizardState>;
  duplicatedFromId?: number;
  /** Why scheduled sends may not go out (cron disabled / unconfigured / stale), or null. */
  cronProblem?: string | null;
};

const PREVIEW_FAILED = "Couldn't count the audience. Check the filters and try again.";

export function BroadcastWizard({
  estimatedAllUsers,
  confirmThreshold,
  webPushConfigured,
  filterOptions,
  initialDraft,
  duplicatedFromId,
  cronProblem,
}: BroadcastWizardProps) {
  const router = useRouter();
  const sender = useBroadcastSend();
  const [step, setStep] = useState(0);
  const [state, setState] = useState<WizardState>(() => ({ ...INITIAL_STATE, ...initialDraft }));
  const [error, setError] = useState<string | null>(null);
  const [audienceCount, setAudienceCount] = useState<number | null>(null);
  const [pushReachable, setPushReachable] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [navigating, setNavigating] = useState(false);
  // Only the latest preview may set the count — an older (slower) one would
  // overwrite it with the reach of filters that are no longer selected.
  const previewSeq = useRef(0);
  // Leaving stops the client loop; the rest then waits for the cron.
  useLeaveWarning(sender.isRunning);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [typedAudience, setTypedAudience] = useState("");

  // Inputs lock while a send runs and after it went out (start a new one explicitly).
  const locked = sender.busy || sender.sent;
  const activeFilterCount = countActiveBroadcastFilters(state.filters);

  const selectedFilterPresetId = useMemo(
    () =>
      ADMIN_BROADCAST_FILTER_PRESETS.find((preset) =>
        broadcastFiltersEqual(preset.filters, state.filters),
      )?.id ?? null,
    [state.filters],
  );

  const audienceSummaryText = useMemo(() => {
    if (previewLoading) return "Calculating reach…";
    if (audienceCount != null) {
      const filters = formatBroadcastFilterSummary(state.filters);
      return filters.length > 0 ? filters.slice(0, 2).join(" · ") : "All linked users";
    }
    return `≈ ${formatNumber(estimatedAllUsers)} linked users`;
  }, [audienceCount, estimatedAllUsers, previewLoading, state.filters]);

  const patch = (partial: Partial<WizardState>) => setState((prev) => ({ ...prev, ...partial }));

  const invalidateAudience = () => {
    // Filters changed: the shown reach is stale until the next preview.
    previewSeq.current += 1;
    setAudienceCount(null);
    setPushReachable(null);
    setPreviewError(null);
    setPreviewLoading(false);
  };

  const patchFilters = (partial: AdminBroadcastFilters) => {
    invalidateAudience();
    setState((prev) => {
      const merged = { ...prev.filters, ...partial };
      const filters = Object.fromEntries(
        Object.entries(merged).filter(([, value]) => value !== undefined),
      ) as AdminBroadcastFilters;
      return { ...prev, filters };
    });
  };

  const applyTemplate = useCallback((template: AdminBroadcastTemplate) => {
    setState((prev) => ({
      ...prev,
      category: template.category,
      title: template.title,
      subtitle: template.subtitle ?? "",
      body: template.body,
      ...(template.internalScreen !== undefined
        ? { linkType: "internal" as const, internalScreen: template.internalScreen }
        : {}),
    }));
    setSelectedTemplateId(template.id);
  }, []);

  const refreshAudience = useCallback(
    async (
      filters: AdminBroadcastFilters,
    ): Promise<{ count: number | null; error: string | null }> => {
      previewSeq.current += 1;
      const seq = previewSeq.current;
      setPreviewLoading(true);
      setPreviewError(null);
      let outcome: { count: number | null; error: string | null; reachable: number | null };
      try {
        const result = await previewBroadcastAudience({ filters });
        outcome = result.ok
          ? {
              count: result.data.totalUsers,
              reachable: result.data.pushReachableUsers,
              error: null,
            }
          : { count: null, reachable: null, error: result.error };
      } catch {
        outcome = { count: null, reachable: null, error: PREVIEW_FAILED };
      }
      if (seq !== previewSeq.current) {
        // Superseded by a newer preview (or the filters changed meanwhile).
        return { count: null, error: null };
      }
      setAudienceCount(outcome.count);
      setPushReachable(outcome.reachable);
      setPreviewError(outcome.error);
      setPreviewLoading(false);
      return { count: outcome.count, error: outcome.error };
    },
    [],
  );

  const applyFilterPreset = useCallback(
    (preset: AdminBroadcastFilterPreset) => {
      const filters = canonicalBroadcastFilters(preset.filters);
      setState((prev) => ({ ...prev, filters }));
      void refreshAudience(filters);
    },
    [refreshAudience],
  );

  const goNext = async () => {
    if (navigating) return;
    setError(null);
    const validationError = validateWizardStep(state, step);
    if (validationError) {
      setError(validationError);
      return;
    }
    const from = step;
    if (from === 1) {
      setNavigating(true);
      try {
        const { count, error: previewFailure } = await refreshAudience(state.filters);
        if (count == null) {
          // Never reach Review with an unknown audience (Send would be disabled with no reason).
          setError(previewFailure ?? PREVIEW_FAILED);
          return;
        }
        if (count === 0) {
          setError("No users match these filters. Adjust targeting before continuing.");
          return;
        }
      } finally {
        setNavigating(false);
      }
    }
    // Advance from the step this click started on — a double click can't skip a step.
    setStep(Math.min(from + 1, WIZARD_STEPS.length - 1));
  };

  const goBack = () => {
    setError(null);
    setConfirmOpen(false);
    setStep((s) => Math.max(s - 1, 0));
  };

  const typedRequired =
    audienceCount != null && requiresTypedConfirmation(audienceCount, confirmThreshold);
  const typedOk =
    !typedRequired ||
    (audienceCount != null && typedConfirmationMatches(typedAudience, audienceCount));

  const handleSend = () => {
    setError(null);
    if (!typedOk) return;
    const typed = parseTypedAudience(typedAudience);
    sender.send(
      {
        ...buildSendInput(state),
        confirmedAudience: typedRequired && typed != null ? typed : undefined,
      },
      {
        onFailed: () => {
          // The audience may have changed since the preview: re-count and ask again.
          setTypedAudience("");
          void refreshAudience(state.filters);
        },
        onScheduled: (replayed) => {
          setConfirmOpen(false);
          // A replay keeps the wizard open so its notice (edits not applied) is seen.
          if (replayed) return;
          router.push("/notifications/broadcasts");
          router.refresh();
        },
        onDone: () => {
          setConfirmOpen(false);
          router.refresh();
        },
      },
    );
  };

  const startNewBroadcast = () => {
    sender.reset();
    setState(INITIAL_STATE);
    setSelectedTemplateId(null);
    invalidateAudience();
    setConfirmOpen(false);
    setError(null);
    setTypedAudience("");
    setStep(0);
  };

  const progress = sender.progress;
  const pct =
    progress && progress.totalUsers > 0
      ? Math.min(100, Math.round((progress.usersProcessed / progress.totalUsers) * 100))
      : 0;
  const shownError = error ?? sender.sendError;
  const finished =
    progress != null && ["completed", "cancelled", "failed"].includes(progress.status);

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <WizardStepIndicator steps={WIZARD_STEPS} currentIndex={step} />

      {shownError ? <Alert variant="error">{shownError}</Alert> : null}
      {duplicatedFromId != null && !sender.sent ? (
        <Alert variant="info">
          Draft copied from broadcast #{duplicatedFromId} — review the message, targeting and
          schedule before sending.
        </Alert>
      ) : null}
      {sender.replayedId != null ? (
        <Alert variant="warning" title="Already sent from this session">
          This send was already created as broadcast #{sender.replayedId} before the connection
          dropped, so any edits made since were <strong>not</strong> applied.{" "}
          <Link href="/notifications/broadcasts" className="font-medium underline">
            Check Broadcast history
          </Link>
          , then use “Compose another broadcast” for a new message.
        </Alert>
      ) : null}
      {cronProblem && step > 0 && state.scheduleMode !== "immediate" ? (
        <Alert variant="warning" title="Scheduled sends may not go out">
          {cronProblem} Send immediately instead, or fix the cron first.
        </Alert>
      ) : null}
      {!webPushConfigured ? (
        <Alert variant="info">
          Web Push not configured — mobile push still works; browser users need VAPID keys.
        </Alert>
      ) : null}

      {progress ? (
        <Alert variant={progress.status === "completed" ? "success" : "info"}>
          <p className="text-sm font-medium">
            {progressLabel(progress.status)}{" "}
            <span className="font-normal tabular-nums text-fg-muted">
              {formatNumber(progress.usersProcessed)} / {formatNumber(progress.totalUsers)} ({pct}%)
            </span>
          </p>
          {!finished ? (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-brand-600 transition-[width]"
                style={{ width: `${pct}%` }}
              />
            </div>
          ) : (
            <Link
              href="/notifications/broadcasts"
              className="mt-1 inline-block text-xs font-medium text-brand-600 hover:underline"
            >
              View history
            </Link>
          )}
        </Alert>
      ) : null}

      {step === 0 ? (
        <BroadcastStepMessage
          state={state}
          patch={patch}
          disabled={locked}
          selectedTemplateId={selectedTemplateId}
          onApplyTemplate={applyTemplate}
        />
      ) : null}

      {step === 1 ? (
        <BroadcastStepTarget
          state={state}
          patch={patch}
          patchFilters={patchFilters}
          disabled={locked}
          filterOptions={filterOptions}
          audienceCount={audienceCount}
          previewLoading={previewLoading}
          previewError={previewError}
          activeFilterCount={activeFilterCount}
          audienceSummaryText={audienceSummaryText}
          selectedFilterPresetId={selectedFilterPresetId}
          onApplyFilterPreset={applyFilterPreset}
          onRefreshAudience={() => void refreshAudience(state.filters)}
        />
      ) : null}

      {step === 2 ? (
        <BroadcastStepReview
          state={state}
          audienceCount={audienceCount}
          pushReachableCount={pushReachable}
          activeFilterCount={activeFilterCount}
          confirmOpen={confirmOpen}
          onOpenConfirm={() => setConfirmOpen(true)}
          onCloseConfirm={() => setConfirmOpen(false)}
          onConfirmSend={handleSend}
          canConfirm={sender.canConfirm && typedOk}
          typedConfirmation={
            typedRequired
              ? { value: typedAudience, onChange: setTypedAudience, matches: typedOk }
              : null
          }
          busy={sender.busy}
          sent={sender.sent}
          onStartNew={startNewBroadcast}
        />
      ) : null}

      <WizardFooter>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {step > 0 ? (
              <button
                type="button"
                className={buttonClasses("ghost", undefined, "sm")}
                onClick={goBack}
                disabled={locked}
              >
                Back
              </button>
            ) : (
              <Link
                href="/notifications/broadcasts"
                className={buttonClasses("ghost", undefined, "sm")}
              >
                Cancel
              </Link>
            )}
          </div>
          {step < WIZARD_STEPS.length - 1 ? (
            <button
              type="button"
              className={buttonClasses("primary", undefined, "sm")}
              onClick={() => void goNext()}
              disabled={locked || navigating || previewLoading}
              aria-busy={navigating || undefined}
            >
              {navigating ? "Counting…" : "Continue"}
            </button>
          ) : null}
        </div>
      </WizardFooter>
    </div>
  );
}
