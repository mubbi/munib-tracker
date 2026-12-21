"use client";

import type {
  AdminBroadcastFilterPreset,
  AdminBroadcastFilters,
  AdminBroadcastInternalScreen,
  AdminBroadcastLinkType,
  AdminBroadcastPlatform,
  AdminBroadcastScheduleMode,
} from "@munib-tracker/shared";
import { ADMIN_BROADCAST_INTERNAL_SCREENS } from "@munib-tracker/shared";
import { BroadcastFilterPresetPicker } from "@/components/notifications/broadcast-filter-preset-picker";
import {
  CollapsibleSection,
  FilterSection,
  ReachBadge,
  ToggleChip,
  WizardPanel,
} from "@/components/notifications/broadcast-wizard-ui";
import {
  FilterOptionChips,
  SingleSelectChips,
} from "@/components/notifications/filter-option-chips";
import { buttonClasses } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import type { BroadcastFilterOptions } from "@/lib/notifications/broadcastFilterOptions";
import { internalScreenNote, internalScreenOptionLabel } from "@/lib/notifications/internalScreens";
import {
  deliverySummary,
  type PatchWizardState,
  tapActionSummary,
  type WizardState,
} from "./broadcast-wizard-state";

type BroadcastStepTargetProps = {
  state: WizardState;
  patch: PatchWizardState;
  patchFilters: (partial: AdminBroadcastFilters) => void;
  disabled: boolean;
  filterOptions: BroadcastFilterOptions;
  audienceCount: number | null;
  previewLoading: boolean;
  /** Why the last reach preview failed (null when it worked or hasn't run). */
  previewError?: string | null;
  activeFilterCount: number;
  audienceSummaryText: string;
  selectedFilterPresetId: string | null;
  onApplyFilterPreset: (preset: AdminBroadcastFilterPreset) => void;
  onRefreshAudience: () => void;
};

export function BroadcastStepTarget({
  state,
  patch,
  patchFilters,
  disabled,
  filterOptions,
  audienceCount,
  previewLoading,
  previewError,
  activeFilterCount,
  audienceSummaryText,
  selectedFilterPresetId,
  onApplyFilterPreset,
  onRefreshAudience,
}: BroadcastStepTargetProps) {
  const filterDraft = state.filters;
  const chipCompact = true;

  return (
    <WizardPanel
      title="Target & deliver"
      description="Audience filters, channels, schedule, and tap destination."
    >
      <div className="space-y-2">
        <CollapsibleSection
          title="Audience"
          defaultOpen
          badge={
            <ReachBadge
              count={audienceCount}
              loading={previewLoading}
              filterCount={activeFilterCount}
            />
          }
          summary={audienceSummaryText}
        >
          <div className="space-y-3">
            <BroadcastFilterPresetPicker
              selectedId={selectedFilterPresetId}
              onApply={onApplyFilterPreset}
              disabled={disabled}
              hasCustomFilters={activeFilterCount > 0}
            />
            <FilterSection title="Platform">
              <FilterOptionChips
                compact={chipCompact}
                label="Platform"
                options={filterOptions.platforms}
                selected={(filterDraft.platforms ?? []) as string[]}
                onChange={(selected) =>
                  patchFilters({
                    platforms: selected.length ? (selected as AdminBroadcastPlatform[]) : undefined,
                  })
                }
                disabled={disabled}
              />
            </FilterSection>
            <FilterSection title="Language">
              <FilterOptionChips
                compact={chipCompact}
                label="Language"
                options={filterOptions.locales}
                selected={filterDraft.locales ?? []}
                onChange={(selected) =>
                  patchFilters({ locales: selected.length ? selected : undefined })
                }
                disabled={disabled}
              />
            </FilterSection>

            <FilterSection title="Activity">
              <SingleSelectChips
                compact={chipCompact}
                label="Active within"
                options={filterOptions.activityPresets}
                value={
                  filterDraft.activeWithinDays != null
                    ? String(filterDraft.activeWithinDays)
                    : undefined
                }
                onChange={(value) =>
                  patchFilters({
                    activeWithinDays: value ? Number(value) : undefined,
                    inactiveForDays: value ? undefined : filterDraft.inactiveForDays,
                  })
                }
                disabled={disabled}
              />
              <SingleSelectChips
                compact={chipCompact}
                label="Inactive for"
                options={filterOptions.activityPresets}
                value={
                  filterDraft.inactiveForDays != null
                    ? String(filterDraft.inactiveForDays)
                    : undefined
                }
                onChange={(value) =>
                  patchFilters({
                    inactiveForDays: value ? Number(value) : undefined,
                    activeWithinDays: value ? undefined : filterDraft.activeWithinDays,
                  })
                }
                disabled={disabled}
              />
            </FilterSection>

            {(filterDraft.platforms?.length ?? 0) > 0 || (filterDraft.locales?.length ?? 0) > 0 ? (
              <p className="text-xs text-fg-subtle">
                Push goes only to each user&apos;s devices that match the platform and language
                filters; users need at least one such device to be included.
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-1">
              {previewError ? (
                <p role="alert" className="mr-auto text-xs text-danger">
                  {previewError}
                </p>
              ) : null}
              <button
                type="button"
                className={buttonClasses("ghost", undefined, "xs")}
                disabled={previewLoading || disabled}
                onClick={onRefreshAudience}
              >
                Refresh reach
              </button>
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          title="Delivery & schedule"
          defaultOpen
          summary={deliverySummary(state.sendInApp, state.sendPush, state.scheduleMode)}
        >
          <div className="space-y-3">
            <div className="flex gap-2">
              <ToggleChip
                label="In-app"
                description="Notification inbox"
                checked={state.sendInApp}
                onChange={(sendInApp) => patch({ sendInApp })}
                disabled={disabled}
              />
              <ToggleChip
                label="Push"
                description="Lock screen alert"
                checked={state.sendPush}
                onChange={(sendPush) => patch({ sendPush })}
                disabled={disabled}
              />
            </div>
            <FormGrid className="gap-3">
              <Field
                label="When"
                className="sm:col-span-2"
                hint={
                  state.scheduleMode === "user_local"
                    ? "Each user gets it when this time arrives in their own time zone (spread over about 26 hours). Users on older app versions, which don't report a time zone, receive it at this time in UTC."
                    : undefined
                }
              >
                <Select
                  value={state.scheduleMode}
                  onChange={(e) =>
                    patch({ scheduleMode: e.target.value as AdminBroadcastScheduleMode })
                  }
                  disabled={disabled}
                  className="text-sm"
                >
                  <option value="immediate">Send immediately</option>
                  <option value="fixed_utc">Fixed UTC for everyone</option>
                  <option value="user_local">Each user&apos;s local time</option>
                </Select>
              </Field>
              {state.scheduleMode !== "immediate" ? (
                <>
                  <Field
                    label={state.scheduleMode === "user_local" ? "Date (local)" : "Date (UTC)"}
                    required
                  >
                    <Input
                      type="date"
                      value={state.scheduleDate}
                      onChange={(e) => patch({ scheduleDate: e.target.value })}
                      required
                      disabled={disabled}
                      className="text-sm"
                    />
                  </Field>
                  <Field
                    label={state.scheduleMode === "user_local" ? "Time (local)" : "Time (UTC)"}
                    required
                  >
                    <Input
                      type="time"
                      value={state.scheduleTime}
                      onChange={(e) => patch({ scheduleTime: e.target.value })}
                      required
                      disabled={disabled}
                      className="text-sm"
                    />
                  </Field>
                </>
              ) : null}
            </FormGrid>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="Tap action" summary={tapActionSummary(state)}>
          <FormGrid className="gap-3">
            <Field label="Destination" className="sm:col-span-2">
              <Select
                value={state.linkType}
                onChange={(e) => patch({ linkType: e.target.value as AdminBroadcastLinkType })}
                disabled={disabled}
                className="text-sm"
              >
                <option value="none">Dashboard (default)</option>
                <option value="internal">In-app screen</option>
                <option value="external">External HTTPS link</option>
              </Select>
            </Field>
            {state.linkType === "internal" ? (
              <Field label="Screen" hint={internalScreenNote(state.internalScreen) ?? undefined}>
                <Select
                  value={state.internalScreen}
                  onChange={(e) =>
                    patch({ internalScreen: e.target.value as AdminBroadcastInternalScreen })
                  }
                  disabled={disabled}
                  className="text-sm"
                >
                  {ADMIN_BROADCAST_INTERNAL_SCREENS.map((screen) => (
                    <option key={screen} value={screen}>
                      {internalScreenOptionLabel(screen)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {state.linkType === "external" ? (
              <Field label="URL" className="sm:col-span-2">
                <Input
                  type="url"
                  value={state.externalUrl}
                  onChange={(e) => patch({ externalUrl: e.target.value })}
                  placeholder="https://munibtracker.app/…"
                  required
                  disabled={disabled}
                  className="text-sm"
                />
              </Field>
            ) : null}
          </FormGrid>
        </CollapsibleSection>
      </div>
    </WizardPanel>
  );
}
