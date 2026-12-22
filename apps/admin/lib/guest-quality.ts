import { authSessionsTable, usersTable } from "@munib-tracker/db/schema";
import { GUEST_FOOTPRINT_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { type SQL, sql } from "drizzle-orm";

/**
 * Genuine vs unverified guests.
 *
 * Web crawlers that execute JavaScript (Googlebot, Lighthouse / PageSpeed, AI
 * crawlers, headless renderers) used to load the web app with a fresh profile
 * on every visit, and each load minted a guest account. The API now refuses
 * guest sessions to automated user agents and the web app never asks for one
 * (`@munib-tracker/shared/automated-user-agent`), but the rows already written
 * remain — and a crawler that spoofs a browser could still get through.
 *
 * A crawler render leaves exactly one footprint: a single auth session that is
 * never refreshed. So a guest only counts as **verified** once it shows
 * something a person does:
 *
 * - came back (a second session — the device id resumed the account), or
 * - stayed past one access-token lifetime (the session was refreshed:
 *   `rotatedAt` is set; access tokens live 15 min), or
 * - owns data a person creates: push / Live Activity tokens, feedback, a
 *   content report, uploads, synced records or any circle activity
 *   (`GUEST_FOOTPRINT_COLUMNS` in `@munib-tracker/shared/guest-retention` —
 *   the API's cleanup job uses the same list).
 *
 * Everything else is **unverified**: crawler renders, plus people who opened the
 * app once for a few minutes and never returned. The API does delete sessions
 * (logout, logout-all, refresh-token reuse, expired refresh), so a guest with
 * zero sessions also counts as unverified. The API deletes unverified guests that own
 * no data once they are 30+ days old (`GuestRetentionService`).
 */

/** `exists (select 1 from "<table>" where "<table>"."<column>" = "users"."id")` per footprint. */
const FOOTPRINT_SQL: SQL[] = GUEST_FOOTPRINT_COLUMNS.map(({ table, column }) => {
  const t = sql.identifier(table);
  return sql`exists (select 1 from ${t} where ${t}.${sql.identifier(column)} = ${usersTable.id})`;
});

const GUEST = sql`${usersTable.accountType} = 'guest'`;

/** Evidence that a person — not a crawler render — used this account. */
// Wrapped in an outer `sql` so it keeps its table qualifiers even when used
// directly as a single-table select field (see `selectField`).
export const HUMAN_SIGNAL_SQL: SQL = sql`${sql`(
  exists (select 1 from ${authSessionsTable} where ${authSessionsTable.userId} = ${usersTable.id} and ${authSessionsTable.rotatedAt} is not null)
  or (select count(*) from ${authSessionsTable} where ${authSessionsTable.userId} = ${usersTable.id}) > 1
  or ${sql.join(FOOTPRINT_SQL, sql` or `)}
)`}`;

/** Guest with evidence of a person behind it. */
export const VERIFIED_GUEST_SQL: SQL = sql`(${GUEST} and ${HUMAN_SIGNAL_SQL})`;

/** Guest with a single, never-refreshed session and nothing else: crawler render or a bounce. */
export const UNVERIFIED_GUEST_SQL: SQL = sql`(${GUEST} and not ${HUMAN_SIGNAL_SQL})`;

/**
 * Postgres twin of the API's account tombstone (`deleted_<32 hex>_closed`,
 * `apps/api/src/auth/account-tombstone.ts`): closing an account keeps the row
 * and `accountType = 'user'` but replaces the email.
 */
export const TOMBSTONE_EMAIL_PATTERN = "^deleted_[a-f0-9]{32}_";

/** A closed (deleted) account: tombstoned email. */
// The pattern is a constant, so it is inlined as a literal (not a bind param).
export const CLOSED_ACCOUNT_SQL: SQL = sql`(coalesce(${usersTable.email}, '') ~* ${sql.raw(`'${TOMBSTONE_EMAIL_PATTERN}'`)})`;

/** A live linked account — signed in with a provider and not closed since. */
export const LINKED_USER_SQL: SQL = sql`(${usersTable.accountType} = 'user' and not ${CLOSED_ACCOUNT_SQL})`;

/**
 * The people KPIs count: live linked accounts plus verified guests. Use it for
 * totals and active-user metrics so crawler rows and closed accounts never
 * inflate them.
 */
export const COUNTED_USER_SQL: SQL = sql`(${LINKED_USER_SQL} or ${VERIFIED_GUEST_SQL})`;

/**
 * A person's sign-up, for sign-up *event* counts (daily chart, 7 / 30 days,
 * net growth): like {@link COUNTED_USER_SQL} but still counting accounts that
 * were closed since — they did sign up, and closures are counted separately.
 */
export const SIGNUP_PERSON_SQL: SQL = sql`(${usersTable.accountType} = 'user' or ${VERIFIED_GUEST_SQL})`;

export const GUEST_QUALITY_FILTERS = ["verified", "unverified"] as const;
export type GuestQualityFilter = (typeof GUEST_QUALITY_FILTERS)[number];

export function parseGuestQuality(value: string | undefined): GuestQualityFilter | undefined {
  return GUEST_QUALITY_FILTERS.find((q) => q === value);
}

export function guestQualityCondition(filter: GuestQualityFilter | undefined): SQL | undefined {
  if (filter === "verified") return VERIFIED_GUEST_SQL;
  if (filter === "unverified") return UNVERIFIED_GUEST_SQL;
  return undefined;
}

export type FootprintTable = (typeof GUEST_FOOTPRINT_COLUMNS)[number]["table"];

/** Why a footprint row proves a person, shown on the user detail page. */
const FOOTPRINT_REASONS: Record<FootprintTable, string> = {
  push_tokens: "registered a push token",
  app_feedback: "sent app feedback",
  content_reports: "filed a content report",
  user_media: "uploaded media",
  sync_records: "synced data",
  live_activity_push_tokens: "registered a Live Activity",
  surface_push_registrations: "registered surface push",
  circle_members: "joined a circle",
  circles: "owns a circle",
  circle_invites: "created a circle invite",
  child_profiles: "created a child profile",
  circle_nearby_sessions: "hosted a nearby join",
  circle_nearby_requests: "asked to join nearby",
};

export type GuestEvidence = {
  accountType: "guest" | "user";
  sessions: { rotatedAt: Date | null }[];
  /** Row count per footprint table (missing = 0). */
  footprints: Partial<Record<FootprintTable, number>>;
};

export type GuestQuality =
  { kind: "linked" } | { kind: "verified"; reasons: string[] } | { kind: "unverified" };

/** Same rule as {@link HUMAN_SIGNAL_SQL}, for a user already loaded on the detail page. */
export function classifyGuest(evidence: GuestEvidence): GuestQuality {
  if (evidence.accountType === "user") return { kind: "linked" };
  const reasons: string[] = [];
  if (evidence.sessions.length > 1) reasons.push("came back (more than one session)");
  if (evidence.sessions.some((s) => s.rotatedAt != null)) {
    reasons.push("stayed past a token refresh");
  }
  for (const { table } of GUEST_FOOTPRINT_COLUMNS) {
    if ((evidence.footprints[table] ?? 0) > 0) reasons.push(FOOTPRINT_REASONS[table]);
  }
  return reasons.length > 0 ? { kind: "verified", reasons } : { kind: "unverified" };
}
