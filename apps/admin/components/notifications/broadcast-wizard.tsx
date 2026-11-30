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
import { useCallback, useMemo, useState } from "react";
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

type BroadcastWizardProps = {
  estimatedAllUsers: number;
  /** Audience size above which the sender must type the count (ADM-17). */
  confirmThreshold: number;
  webPushConfigured: boolean;
  filterOptions: BroadcastFilterOptions;
};

export function BroadcastWizard({
  estimatedAllUsers,
  confirmThreshold,
  webPushConfigured,
  filterOptions,
}: BroadcastWizardProps) {
  const router = useRouter();
  const sender = useBroadcastSend();
  const [step, setStep] = useState(0);
  const [state, setState] = useState<WizardState>(INITIAL_STATE);
  const [error, setError] = useState<string | null>(null);
  const [audienceCount, setAudienceCount] = useState<number | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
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

  const patchFilters = (partial: AdminBroadcastFilters) =>
    setState((prev) => {
      const merged = { ...prev.filters, ...partial };
      const filters = Object.fromEntries(
        Object.entries(merged).filter(([, value]) => value !== undefined),
      ) as AdminBroadcastFilters;
      return { ...prev, filters };
    });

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

  const refreshAudience = useCallback(async (filters: AdminBroadcastFilters) => {
    setPreviewLoading(true);
    try {
      const result = await previewBroadcastAudience({ filters });
      const totalUsers = result.ok ? result.data.totalUsers : null;
      setAudienceCount(totalUsers);
      return totalUsers;
    } catch {
      setAudienceCount(null);
      return null;
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const applyFilterPreset = useCallback(
    (preset: AdminBroadcastFilterPreset) => {
      const filters = canonicalBroadcastFilters(preset.filters);
      setState((prev) => ({ ...prev, filters }));
      void refreshAudience(filters);
    },
    [refreshAudience],
  );

  const goNext = async () => {
    setError(null);
    const validationError = validateWizardStep(state, step);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (step === 1) {
      const count = await refreshAudience(state.filters);
      if (count === 0) {
        setError("No users match these filters. Adjust targeting before continuing.");
        return;
      }
    }
    setStep((s) => Math.min(s + 1, WIZARD_STEPS.length - 1));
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
        onScheduled: () => {
          setConfirmOpen(false);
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
    setAudienceCount(null);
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
              disabled={locked}
            >
              Continue
            </button>
          ) : null}
        </div>
      </WizardFooter>
    </div>
  );
}
