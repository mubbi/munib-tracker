/**
 * Pure helpers for the Users module (list segments, session state, guest
 * cleanup estimates and "will this action un-verify the guest?" warnings).
 * No DB imports — unit-tested in `user-support.test.ts`.
 */
import { GUEST_PURGE_DEFAULT_DAYS } from "@munib-tracker/shared/guest-retention";
import {
  classifyGuest,
  type FootprintTable,
  type GuestEvidence,
  type GuestQualityFilter,
  parseGuestQuality,
} from "./guest-quality";

export type AccountTypeFilter = "guest" | "user" | "closed";

/** One-click account segments above the Users table. */
export const USER_SEGMENTS = [
  { id: "all", label: "All", params: {} },
  { id: "linked", label: "Linked", params: { accountType: "user" } },
  { id: "guests", label: "All guests", params: { accountType: "guest" } },
  {
    id: "verified",
    label: "Verified guests",
    params: { accountType: "guest", guestQuality: "verified" },
  },
  {
    id: "unverified",
    label: "Unverified guests",
    params: { accountType: "guest", guestQuality: "unverified" },
  },
  { id: "closed", label: "Closed", params: { accountType: "closed" } },
] as const satisfies readonly {
  id: string;
  label: string;
  params: Partial<Record<"accountType" | "guestQuality", string>>;
}[];

export type UserSegmentId = (typeof USER_SEGMENTS)[number]["id"];

export type UserSegmentFilters = {
  accountType?: AccountTypeFilter;
  guestQuality?: GuestQualityFilter;
  segment: UserSegmentId;
};

/**
 * Effective account filters from the raw query string. Guest quality only
 * applies to guests, so it wins over a contradictory `accountType=user` — and
 * the select, tabs and pagination must all show this effective value.
 */
export function resolveUserSegment(
  accountTypeRaw: string | undefined,
  guestQualityRaw: string | undefined,
): UserSegmentFilters {
  const guestQuality = parseGuestQuality(guestQualityRaw);
  if (guestQuality) return { accountType: "guest", guestQuality, segment: guestQuality };
  if (accountTypeRaw === "user") return { accountType: "user", segment: "linked" };
  if (accountTypeRaw === "guest") return { accountType: "guest", segment: "guests" };
  if (accountTypeRaw === "closed") return { accountType: "closed", segment: "closed" };
  return { segment: "all" };
}

export const USER_SORTS = ["created", "lastActive"] as const;
export type UserSort = (typeof USER_SORTS)[number];

export function parseUserSort(raw: string | undefined): UserSort {
  return raw === "lastActive" ? "lastActive" : "created";
}

type SessionTimes = { refreshExpiresAt: Date };

/** A session still works while its refresh token can be used. */
export function isSessionActive(session: SessionTimes, now: Date = new Date()): boolean {
  return session.refreshExpiresAt.getTime() > now.getTime();
}

/**
 * Earliest moment the API's cleanup job can delete an unverified guest that owns
 * no data: `purgeDays` after sign-up, and never while a session can still be
 * refreshed. `GUEST_PURGE_AFTER_DAYS` is API config the admin can't read, so
 * this assumes the default.
 */
export function estimatedGuestPurgeAt(
  user: { createdAt: Date },
  sessions: readonly SessionTimes[],
  purgeDays: number = GUEST_PURGE_DEFAULT_DAYS,
): Date {
  let at = user.createdAt.getTime() + purgeDays * 86_400_000;
  for (const s of sessions) at = Math.max(at, s.refreshExpiresAt.getTime());
  return new Date(at);
}

/** Opening line of the unverified-guest banner, worded by session count. */
export function unverifiedGuestSummary(sessionCount: number): string {
  if (sessionCount === 0) {
    return "No auth sessions and no data — the account was created but never used again.";
  }
  return "One never-refreshed session and nothing else — a search-engine or AI crawler render, or someone who opened the app once and left.";
}

export type SupportChange =
  | { kind: "revokeSession"; sessionId: string }
  | { kind: "revokeAllSessions" }
  | { kind: "clearPushTokens" };

type EvidenceWithSessions = Omit<GuestEvidence, "sessions"> & {
  sessions: readonly { id: string; rotatedAt: Date | null }[];
};

/** Evidence as it would look after `change` (sessions or push tokens removed). */
function evidenceAfter(evidence: EvidenceWithSessions, change: SupportChange): GuestEvidence {
  if (change.kind === "clearPushTokens") {
    return {
      ...evidence,
      sessions: [...evidence.sessions],
      footprints: { ...evidence.footprints, push_tokens: 0 },
    };
  }
  const sessions =
    change.kind === "revokeAllSessions"
      ? []
      : evidence.sessions.filter((s) => s.id !== change.sessionId);
  return { ...evidence, sessions };
}

/**
 * True when `change` turns a verified guest into an unverified one — which
 * makes it a cleanup candidate (`GuestRetentionService` deletes unverified
 * guests with no data once their last session expires).
 */
export function wouldUnverifyGuest(evidence: EvidenceWithSessions, change: SupportChange): boolean {
  const before = classifyGuest({ ...evidence, sessions: [...evidence.sessions] });
  if (before.kind !== "verified") return false;
  return classifyGuest(evidenceAfter(evidence, change)).kind === "unverified";
}

export const UNVERIFY_WARNING =
  "This guest would then look like a crawler render (unverified): it drops out of people counts, and once its last session expires the API's cleanup job can delete the account.";

/** Row label per footprint table on the user detail "Data footprint" card. */
export const FOOTPRINT_LABELS: Record<FootprintTable, string> = {
  push_tokens: "Push tokens",
  app_feedback: "App feedback",
  content_reports: "Content reports",
  user_media: "Uploaded media",
  sync_records: "Synced records",
  live_activity_push_tokens: "Live Activity tokens",
  surface_push_registrations: "Surface push registrations",
  circle_members: "Circle memberships",
  circles: "Circles owned",
  circle_invites: "Circle invites created",
  child_profiles: "Child profiles",
  circle_nearby_sessions: "Nearby join sessions hosted",
  circle_nearby_requests: "Nearby join requests",
};

/** Admin module path that lists a footprint table's rows for one user, if any. */
const FOOTPRINT_MODULES: Partial<Record<FootprintTable, string>> = {
  content_reports: "/reports",
  app_feedback: "/feedback",
  user_media: "/media",
};

export function footprintLink(
  table: FootprintTable,
  userId: string,
): { module: string; href: string } | undefined {
  const module = FOOTPRINT_MODULES[table];
  return module
    ? { module, href: `${module}?${new URLSearchParams({ userId }).toString()}` }
    : undefined;
}
