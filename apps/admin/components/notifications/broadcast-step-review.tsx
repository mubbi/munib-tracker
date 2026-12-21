"use client";

import { BroadcastNotificationPreview } from "@/components/notifications/broadcast-notification-preview";
import { BroadcastSendSummary } from "@/components/notifications/broadcast-send-summary";
import { WizardPanel } from "@/components/notifications/broadcast-wizard-ui";
import { buttonClasses } from "@/components/ui/button";
import { internalScreenNote } from "@/lib/notifications/internalScreens";
import { formatNumber } from "@/lib/utils";
import { tapActionSummary, type WizardState } from "./broadcast-wizard-state";

type BroadcastStepReviewProps = {
  state: WizardState;
  audienceCount: number | null;
  /** Audience users with a matching push token (null = unknown). */
  pushReachableCount?: number | null;
  activeFilterCount: number;
  confirmOpen: boolean;
  onOpenConfirm: () => void;
  onCloseConfirm: () => void;
  onConfirmSend: () => void;
  /** False while a create/send is pending and after this session's broadcast was sent. */
  canConfirm: boolean;
  busy: boolean;
  sent: boolean;
  onStartNew: () => void;
  /** Large-broadcast safeguard: the sender types the audience size (null = not required). */
  typedConfirmation: { value: string; onChange: (value: string) => void; matches: boolean } | null;
};

export function BroadcastStepReview({
  state,
  audienceCount,
  pushReachableCount = null,
  activeFilterCount,
  confirmOpen,
  onOpenConfirm,
  onCloseConfirm,
  onConfirmSend,
  canConfirm,
  busy,
  sent,
  onStartNew,
  typedConfirmation,
}: BroadcastStepReviewProps) {
  return (
    <WizardPanel
      title="Review"
      description="Confirm before sending — immediate sends start right away."
    >
      <div className="grid gap-3 lg:grid-cols-[1fr_minmax(280px,320px)] lg:items-start">
        <div className="space-y-3">
          <BroadcastSendSummary
            totalUsers={audienceCount ?? 0}
            pushReachableUsers={pushReachableCount}
            title={state.title}
            category={state.category}
            body={state.body}
            subtitle={state.subtitle}
            sendInApp={state.sendInApp}
            sendPush={state.sendPush}
            scheduleMode={state.scheduleMode}
            scheduleDate={state.scheduleDate}
            scheduleTime={state.scheduleTime}
            linkType={state.linkType}
            tapAction={tapActionSummary(state)}
            filters={state.filters}
            activeFilterCount={activeFilterCount}
          />
          {state.linkType === "internal" && internalScreenNote(state.internalScreen) ? (
            <p className="rounded-md border border-warning-line bg-warning-bg/40 p-2 text-xs text-fg">
              {internalScreenNote(state.internalScreen)}
            </p>
          ) : null}
          {sent && !busy ? (
            <button
              type="button"
              className={buttonClasses("secondary", "w-full sm:w-auto", "sm")}
              onClick={onStartNew}
            >
              Compose another broadcast
            </button>
          ) : !confirmOpen ? (
            <button
              type="button"
              className={buttonClasses("danger", "w-full sm:w-auto", "sm")}
              disabled={!canConfirm || audienceCount == null || audienceCount === 0}
              onClick={onOpenConfirm}
            >
              Send to {formatNumber(audienceCount ?? 0)} users
            </button>
          ) : (
            <div className="rounded-md border border-danger-line bg-danger-bg/30 p-3">
              <p className="text-xs font-medium text-fg">
                {state.scheduleMode === "immediate"
                  ? "Start sending now? Delivery begins immediately."
                  : "Schedule this broadcast for the chosen time?"}
              </p>
              {typedConfirmation ? (
                <label className="mt-2 block text-xs text-fg">
                  This is a large broadcast. Type the audience size,{" "}
                  <span className="font-semibold tabular-nums">
                    {formatNumber(audienceCount ?? 0)}
                  </span>
                  , to enable Confirm.
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={typedConfirmation.value}
                    onChange={(e) => typedConfirmation.onChange(e.target.value)}
                    disabled={busy}
                    aria-invalid={typedConfirmation.value !== "" && !typedConfirmation.matches}
                    className="mt-1 block w-40 rounded-md border border-line bg-surface px-2 py-1 text-sm tabular-nums"
                  />
                </label>
              ) : null}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className={buttonClasses("secondary", undefined, "xs")}
                  disabled={busy}
                  onClick={onCloseConfirm}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={buttonClasses("danger", undefined, "xs")}
                  disabled={!canConfirm}
                  aria-busy={busy}
                  onClick={onConfirmSend}
                >
                  {busy ? "Sending…" : "Confirm send"}
                </button>
              </div>
            </div>
          )}
        </div>
        <BroadcastNotificationPreview
          compact
          title={state.title}
          subtitle={state.subtitle}
          body={state.body}
        />
      </div>
    </WizardPanel>
  );
}
