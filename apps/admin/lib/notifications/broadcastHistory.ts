/**
 * Pure helpers for the broadcast history (table, filters, row actions) and the
 * "Duplicate" draft. Dependency-light and DB-free so client components and
 * tests can import them.
 */
import {
  ADMIN_BROADCAST_CATEGORIES,
  ADMIN_BROADCAST_SCHEDULE_MODES,
  ADMIN_BROADCAST_STATUSES,
  type AdminBroadcastCategory,
  type AdminBroadcastFilters,
  type AdminBroadcastInternalScreen,
  type AdminBroadcastLinkType,
  type AdminBroadcastScheduleMode,
  type AdminBroadcastStatus,
  isAdminBroadcastInternalScreen,
  type ScheduledWallClock,
} from "@munib-tracker/shared/admin-broadcasts";

export const BROADCAST_SCHEDULE_LABELS: Record<AdminBroadcastScheduleMode, string> = {
  immediate: "Immediately",
  fixed_utc: "Fixed time (UTC)",
  user_local: "Each user's local time",
};

/** An immediate send still active this long after it started (or was created) needs a look. */
export const BROADCAST_STALLED_AFTER_MS = 30 * 60_000;

const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["pending", "scheduled", "processing"]);

/** The broadcast columns the history helpers read. */
export type BroadcastHistoryRow = {
  status: string;
  scheduleMode: string;
  scheduledAt: Date | null;
  scheduledWallClock: ScheduledWallClock | null;
  startedAt: Date | null;
  createdAt: Date;
  totalUsers: number | null;
  usersProcessed: number;
};

export type BroadcastHistoryFilters = {
  status?: AdminBroadcastStatus;
  scheduleMode?: AdminBroadcastScheduleMode;
  category?: AdminBroadcastCategory;
  q?: string;
};

function pick<T extends string>(allowed: readonly T[], raw: string | undefined): T | undefined {
  const value = raw?.trim();
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** Allow-listed history filters from the query string (unknown values are dropped). */
export function parseBroadcastHistoryFilters(params: {
  status?: string;
  mode?: string;
  category?: string;
  q?: string;
}): BroadcastHistoryFilters {
  const q = params.q?.trim().slice(0, 200);
  return {
    status: pick(ADMIN_BROADCAST_STATUSES, params.status),
    scheduleMode: pick(ADMIN_BROADCAST_SCHEDULE_MODES, params.mode),
    category: pick(ADMIN_BROADCAST_CATEGORIES, params.category),
    q: q || undefined,
  };
}

/** Immediate send still pending / processing long after it should have finished. */
export function isBroadcastStalled(row: BroadcastHistoryRow, now: Date = new Date()): boolean {
  if (row.scheduleMode !== "immediate") return false;
  if (row.status !== "pending" && row.status !== "processing") return false;
  const since = row.startedAt ?? row.createdAt;
  return now.getTime() - since.getTime() > BROADCAST_STALLED_AFTER_MS;
}

export type BroadcastRowActionState = {
  canCancel: boolean;
  /** `failed` only — Resume hands the row back to the queue (`pending` / `scheduled`). */
  canResume: boolean;
  /** Drive batches from this browser now (immediate, or a fixed-UTC send that is due). */
  canProcessNow: boolean;
};

/**
 * Which row actions make sense. `user_local` rows stay `processing` for ~26 h
 * while zones come due — the cron delivers them, so there is no Resume or
 * Process now for them (Cancel still works).
 */
export function broadcastRowActionState(
  row: BroadcastHistoryRow,
  now: Date = new Date(),
): BroadcastRowActionState {
  const active = ACTIVE_STATUSES.has(row.status);
  const due =
    row.scheduleMode === "immediate" ||
    (row.scheduleMode === "fixed_utc" &&
      row.scheduledAt != null &&
      row.scheduledAt.getTime() <= now.getTime());
  return {
    canCancel: active,
    canResume: row.status === "failed",
    canProcessNow: active && due,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

function wallClockLabel(wall: ScheduledWallClock): string {
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)} ${pad(wall.hour)}:${pad(wall.minute)}`;
}

/** "Immediately" / "2026-12-24 09:00 UTC" / "2026-12-24 09:00 each user's local time". */
export function formatBroadcastSchedule(row: BroadcastHistoryRow): {
  label: string;
  detail: string | null;
} {
  const mode = row.scheduleMode as AdminBroadcastScheduleMode;
  const label = BROADCAST_SCHEDULE_LABELS[mode] ?? row.scheduleMode.replace(/_/g, " ");
  if (mode === "fixed_utc" && row.scheduledAt) {
    const iso = row.scheduledAt.toISOString();
    return { label, detail: `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` };
  }
  if (mode === "user_local" && row.scheduledWallClock) {
    return { label, detail: `${wallClockLabel(row.scheduledWallClock)} local` };
  }
  return { label, detail: null };
}

/** Users a finished broadcast never reached (e.g. a `user_local` window closed), else 0. */
export function broadcastShortfall(row: BroadcastHistoryRow): number {
  if (row.status !== "completed" || row.totalUsers == null) return 0;
  return Math.max(0, row.totalUsers - row.usersProcessed);
}

/** Rounded share (0–100) or null when the base is zero. */
export function percentOf(part: number, whole: number): number | null {
  if (!Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((part / whole) * 100);
}

/** The broadcast columns a "Duplicate" draft copies. */
export type BroadcastDuplicateSource = {
  category: AdminBroadcastCategory;
  title: string;
  subtitle: string | null;
  body: string;
  filters: AdminBroadcastFilters | null;
  sendInApp: boolean;
  sendPush: boolean;
  linkType: AdminBroadcastLinkType;
  externalUrl: string | null;
  routeData: Record<string, unknown> | null;
};

export type BroadcastDuplicateDraft = {
  category: AdminBroadcastCategory;
  title: string;
  subtitle: string;
  body: string;
  filters: AdminBroadcastFilters;
  sendInApp: boolean;
  sendPush: boolean;
  linkType: AdminBroadcastLinkType;
  internalScreen: AdminBroadcastInternalScreen;
  externalUrl: string;
};

/**
 * Wizard draft copied from a past broadcast — content, targeting, channels and
 * tap action; never its schedule (a past date) or its idempotency key.
 */
export function broadcastDuplicateDraft(source: BroadcastDuplicateSource): BroadcastDuplicateDraft {
  const href = source.routeData?.href;
  const internalScreen =
    typeof href === "string" && isAdminBroadcastInternalScreen(href) ? href : "/";
  return {
    category: source.category,
    title: source.title,
    subtitle: source.subtitle ?? "",
    body: source.body,
    filters: source.filters ?? {},
    sendInApp: source.sendInApp,
    sendPush: source.sendPush,
    linkType: source.linkType,
    internalScreen,
    externalUrl: source.externalUrl ?? "",
  };
}
