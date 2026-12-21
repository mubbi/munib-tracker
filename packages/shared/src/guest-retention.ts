/**
 * Shared definition of an **unverified guest**, used by the admin console's
 * metrics (`apps/admin/lib/guest-quality.ts`) and the API's cleanup job
 * (`apps/api/src/auth/guest-retention.service.ts`) so both always agree.
 *
 * A guest is *verified* when a person is evident:
 * - it has more than one auth session (the device id resumed the account), or
 * - a session was refreshed (`auth_sessions.rotatedAt` is set — access tokens
 *   live 15 min, so someone stayed), or
 * - it owns a row in any table below.
 *
 * Everything else is *unverified*: one short session and nothing else —
 * crawler renders from before bot filtering, or someone who opened the app
 * once and left. The API deletes those that own no data at all
 * ({@link GUEST_RETAINED_DATA_COLUMNS}) once they are old and their session can
 * no longer be refreshed.
 */

/** Tables whose rows prove a person used the account (beyond its auth sessions). */
export const GUEST_FOOTPRINT_COLUMNS = [
  { table: "push_tokens", column: "userId" },
  { table: "app_feedback", column: "userId" },
  { table: "content_reports", column: "userId" },
  { table: "user_media", column: "userId" },
  { table: "sync_records", column: "userId" },
  { table: "live_activity_push_tokens", column: "userId" },
  { table: "surface_push_registrations", column: "userId" },
  // Circles store user ids without foreign keys (`purgeUserCircleData` cleans
  // them up on account deletion), so any circle activity keeps the account.
  { table: "circle_members", column: "memberId" },
  { table: "circles", column: "ownerId" },
  { table: "circle_invites", column: "createdBy" },
  { table: "child_profiles", column: "createdBy" },
  { table: "circle_nearby_sessions", column: "createdBy" },
  { table: "circle_nearby_requests", column: "requesterId" },
] as const;

/**
 * Rows that keep an unverified guest from being deleted: every footprint above,
 * plus data that is not evidence of a person but would be lost with the
 * account — OSS download-failure reports (a crawler render can file one) are
 * ops history and cascade-delete with their user.
 *
 * Plus the remaining circle references (guests may use khatm groups). They have
 * no foreign keys and can outlive a membership row (a khatm's creator, a done
 * part's reader, a member's signals / nudges / ownership offers), and the
 * cleanup deletes users directly — without `purgeUserCircleData`, which nulls
 * or removes them on account deletion — so a guest that still owns any is kept
 * rather than left dangling in someone's circle.
 */
export const GUEST_RETAINED_DATA_COLUMNS = [
  ...GUEST_FOOTPRINT_COLUMNS,
  { table: "oss_content_download_failures", column: "userId" },
  { table: "daily_signals", column: "memberId" },
  { table: "group_khatms", column: "createdBy" },
  { table: "khatm_parts", column: "assigneeMemberId" },
  { table: "circle_nudges", column: "fromMember" },
  { table: "circle_nudges", column: "toMember" },
  { table: "circle_ownership_transfers", column: "fromMemberId" },
  { table: "circle_ownership_transfers", column: "toMemberId" },
] as const;

/** Default age (days since sign-up) before an unverified guest is deleted. */
export const GUEST_PURGE_DEFAULT_DAYS = 30;
