"use client";

import type { AdminBroadcastCategory, AdminBroadcastTemplate } from "@munib-tracker/shared";
import {
  ADMIN_BROADCAST_BODY_MAX,
  ADMIN_BROADCAST_SUBTITLE_MAX,
  ADMIN_BROADCAST_TITLE_MAX,
} from "@munib-tracker/shared";
import { BroadcastNotificationPreview } from "@/components/notifications/broadcast-notification-preview";
import { BroadcastTemplatePicker } from "@/components/notifications/broadcast-template-picker";
import { CharCountField, WizardPanel } from "@/components/notifications/broadcast-wizard-ui";
import { Field, FormGrid } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import type { PatchWizardState, WizardState } from "./broadcast-wizard-state";

type BroadcastStepMessageProps = {
  state: WizardState;
  patch: PatchWizardState;
  disabled: boolean;
  selectedTemplateId: string | null;
  onApplyTemplate: (template: AdminBroadcastTemplate) => void;
};

export function BroadcastStepMessage({
  state,
  patch,
  disabled,
  selectedTemplateId,
  onApplyTemplate,
}: BroadcastStepMessageProps) {
  const hasMessageContent =
    Boolean(state.title.trim()) || Boolean(state.subtitle.trim()) || Boolean(state.body.trim());

  return (
    <WizardPanel title="Compose" description="Short copy works best on lock screens.">
      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(280px,320px)] lg:items-start">
        <div className="space-y-3">
          <BroadcastTemplatePicker
            selectedId={selectedTemplateId}
            onApply={onApplyTemplate}
            disabled={disabled}
            hasExistingContent={hasMessageContent}
          />
          <FormGrid className="gap-3">
            <Field label="Category" required className="sm:col-span-2">
              <Select
                value={state.category}
                onChange={(e) => patch({ category: e.target.value as AdminBroadcastCategory })}
                disabled={disabled}
                className="text-sm"
              >
                <option value="product_news">Product news</option>
                <option value="content">Content</option>
                <option value="reminder">Reminder</option>
                <option value="general">General</option>
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <CharCountField
                compact
                label="Title"
                required
                maxLength={ADMIN_BROADCAST_TITLE_MAX}
                value={state.title}
                onChange={(title) => patch({ title })}
                disabled={disabled}
                placeholder="What's new"
              />
            </div>
            <div className="sm:col-span-2">
              <CharCountField
                compact
                label="Subtitle"
                maxLength={ADMIN_BROADCAST_SUBTITLE_MAX}
                value={state.subtitle}
                onChange={(subtitle) => patch({ subtitle })}
                disabled={disabled}
              />
            </div>
            <div className="sm:col-span-2">
              <CharCountField
                compact
                label="Body"
                required
                multiline
                rows={3}
                maxLength={ADMIN_BROADCAST_BODY_MAX}
                value={state.body}
                onChange={(body) => patch({ body })}
                disabled={disabled}
              />
            </div>
          </FormGrid>
        </div>
        <BroadcastNotificationPreview
          compact
          className="lg:sticky lg:top-3"
          title={state.title}
          subtitle={state.subtitle}
          body={state.body}
        />
      </div>
    </WizardPanel>
  );
}
