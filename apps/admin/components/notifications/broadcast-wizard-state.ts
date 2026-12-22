import type {
  AdminBroadcastCategory,
  AdminBroadcastFilters,
  AdminBroadcastInternalScreen,
  AdminBroadcastLinkType,
  AdminBroadcastScheduleMode,
} from "@munib-tracker/shared";
import { INTERNAL_SCREEN_LABELS } from "@/lib/notifications/internalScreens";
import type { BroadcastSendInput } from "./use-broadcast-send";

export const WIZARD_STEPS = [
  { id: "message", label: "Message" },
  { id: "target", label: "Target & deliver" },
  { id: "review", label: "Review" },
] as const;

export type WizardState = {
  category: AdminBroadcastCategory;
  title: string;
  subtitle: string;
  body: string;
  filters: AdminBroadcastFilters;
  sendInApp: boolean;
  sendPush: boolean;
  scheduleMode: AdminBroadcastScheduleMode;
  scheduleDate: string;
  scheduleTime: string;
  linkType: AdminBroadcastLinkType;
  internalScreen: AdminBroadcastInternalScreen;
  externalUrl: string;
};

export type PatchWizardState = (partial: Partial<WizardState>) => void;

export const INITIAL_STATE: WizardState = {
  category: "product_news",
  title: "",
  subtitle: "",
  body: "",
  filters: {},
  sendInApp: true,
  sendPush: true,
  scheduleMode: "immediate",
  scheduleDate: "",
  scheduleTime: "",
  linkType: "none",
  internalScreen: "/",
  externalUrl: "",
};

export function deliverySummary(
  sendInApp: boolean,
  sendPush: boolean,
  scheduleMode: AdminBroadcastScheduleMode,
): string {
  const channels =
    [sendInApp && "In-app", sendPush && "Push"].filter(Boolean).join(" + ") || "No channel";
  const when =
    scheduleMode === "immediate"
      ? "now"
      : scheduleMode === "fixed_utc"
        ? "scheduled UTC"
        : "each user's local time";
  return `${channels} · ${when}`;
}

export function tapActionSummary(state: WizardState): string {
  if (state.linkType === "none") return "Dashboard (default)";
  if (state.linkType === "external") return state.externalUrl.trim() || "External URL required";
  return `${INTERNAL_SCREEN_LABELS[state.internalScreen] ?? state.internalScreen} (${state.internalScreen})`;
}

export function validateWizardStep(state: WizardState, index: number): string | null {
  if (index === 0) {
    if (!state.title.trim()) return "Title is required";
    if (!state.body.trim()) return "Body is required";
  }
  if (index === 1) {
    if (!state.sendInApp && !state.sendPush) return "Enable at least one delivery channel";
    if (state.scheduleMode !== "immediate" && (!state.scheduleDate || !state.scheduleTime)) {
      return "Schedule date and time are required";
    }
    if (state.linkType === "external" && !state.externalUrl.trim()) {
      return "External URL is required";
    }
  }
  return null;
}

export function buildSendInput(state: WizardState): BroadcastSendInput {
  return {
    category: state.category,
    title: state.title.trim(),
    body: state.body.trim(),
    subtitle: state.subtitle.trim() || undefined,
    sendInApp: state.sendInApp,
    sendPush: state.sendPush,
    scheduleMode: state.scheduleMode,
    scheduleDate: state.scheduleDate || undefined,
    scheduleTime: state.scheduleTime || undefined,
    linkType: state.linkType,
    internalScreen: state.internalScreen,
    externalUrl: state.externalUrl.trim() || undefined,
    filters: state.filters,
  };
}
