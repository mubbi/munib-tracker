import { createHmac } from "node:crypto";
import type { AdminRole } from "@munib-tracker/db/schema";
import type { AuditInput } from "./audit";
import { canViewUserData } from "./permissions";

/**
 * Audit trail for VIEWS of personal data (owner decision): opening a record
 * that shows user-level identifiers to the viewer's role, and running a search
 * that can match on user identity. Pure core — `lib/pii-audit.ts` wires it to
 * Next (`headers()`, `after()`) and the database.
 */

export const PII_AUDIT_ACTIONS = {
  viewUser: "view_user",
  viewContentReport: "view_content_report",
  viewContactMessage: "view_contact_message",
  viewOssFailure: "view_oss_failure",
  search: "search_personal_data",
} as const;

export type PiiAuditAction = (typeof PII_AUDIT_ACTIONS)[keyof typeof PII_AUDIT_ACTIONS];

/** A repeat of the same view / search by the same admin within this window is not re-logged. */
export const PII_AUDIT_DEDUPE_MS = 60_000;

export type PiiSearchModule =
  | "users"
  | "reports"
  | "feedback"
  | "oss_failures"
  | "contact_messages";

export type PiiAuditEvent =
  | {
      kind: "view";
      action: Exclude<PiiAuditAction, "search_personal_data">;
      targetType: string;
      targetId: string;
    }
  | {
      kind: "search";
      module: PiiSearchModule;
      query: string;
      /** Rows returned on the page that rendered. */
      resultCount: number;
      /** More results exist on later pages. */
      hasMore?: boolean;
    };

export type PiiAuditActor = {
  adminUserId: number;
  email: string;
  role: AuditInput["adminRole"];
  ipAddress?: string;
};

/**
 * The view event to audit, or null when nothing personal is rendered for this
 * role (roles that see "hidden" instead of identifiers) or the record has no
 * user attached.
 */
export function identityViewEvent(
  role: AdminRole,
  view: Omit<Extract<PiiAuditEvent, { kind: "view" }>, "kind">,
  options: { hasIdentity?: boolean } = {},
): PiiAuditEvent | null {
  if (!canViewUserData(role) || options.hasIdentity === false) return null;
  return { kind: "view", ...view };
}

/** The search event to audit, or null for an empty query or a role whose search can't match identity. */
export function identitySearchEvent(
  role: AdminRole,
  search: Omit<Extract<PiiAuditEvent, { kind: "search" }>, "kind" | "query"> & {
    query: string | null | undefined;
  },
): PiiAuditEvent | null {
  const query = search.query ?? "";
  if (!canViewUserData(role) || !normalizeSearchQuery(query)) return null;
  return { kind: "search", ...search, query };
}

/** Same text → same hash: trimmed, case-folded, inner whitespace collapsed. */
export function normalizeSearchQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Keyed hash of a search query. The search text is itself personal data (an
 * email, a device id), so audit rows store only this: HMAC-SHA256 under a key
 * derived from `ADMIN_SESSION_SECRET` with a purpose label (never the raw
 * secret as the key). Rotating that secret changes future hashes.
 */
export function searchQueryHash(query: string, secret: string): string {
  const key = createHmac("sha256", secret).update("admin-pii-search-audit-v1").digest();
  return createHmac("sha256", key).update(normalizeSearchQuery(query)).digest("hex");
}

/** The audit row for an event (search text already hashed), or null for an empty search. */
export function buildPiiAuditEntry(
  actor: PiiAuditActor,
  event: PiiAuditEvent,
  secret: string | undefined,
): AuditInput | null {
  const base = {
    adminUserId: actor.adminUserId,
    adminEmail: actor.email,
    adminRole: actor.role,
    ipAddress: actor.ipAddress,
  };
  if (event.kind === "view") {
    return {
      ...base,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
    };
  }
  if (!normalizeSearchQuery(event.query)) return null;
  // Without a secret (local dev only — production requires it) nothing about the text is kept.
  const queryHash = secret ? searchQueryHash(event.query, secret) : "unavailable";
  return {
    ...base,
    action: PII_AUDIT_ACTIONS.search,
    targetType: event.module,
    targetId: queryHash,
    metadata: {
      module: event.module,
      queryHash,
      resultCount: event.resultCount,
      hasMore: event.hasMore === true,
      hash: "hmac-sha256-v1",
    },
  };
}

export type PiiAuditDeps = {
  /** Next prefetch / segment-prefetch request: never a real view. */
  isPrefetch: boolean;
  secret: string | undefined;
  /** True when the same admin wrote the same action + target since `since`. */
  hasRecent(entry: AuditInput, since: Date): Promise<boolean>;
  write(entry: AuditInput): Promise<void>;
  /** Run after the response (`after()` in Next); tests run it inline. */
  schedule(task: () => Promise<void>): void;
  now?: () => Date;
  logError?: (message: string) => void;
};

export type PiiAuditOutcome = "scheduled" | "skipped_prefetch" | "skipped_empty" | "error";

/**
 * Record a personal-data view without ever failing or slowing the page: the
 * de-dup check and the insert run after the response, and any error is logged
 * and swallowed (this is a read path).
 */
export function recordPersonalDataAccess(
  actor: PiiAuditActor,
  event: PiiAuditEvent,
  deps: PiiAuditDeps,
): PiiAuditOutcome {
  if (deps.isPrefetch) return "skipped_prefetch";
  const entry = buildPiiAuditEntry(actor, event, deps.secret);
  if (!entry) return "skipped_empty";
  const now = deps.now ?? (() => new Date());
  deps.schedule(async () => {
    try {
      const since = new Date(now().getTime() - PII_AUDIT_DEDUPE_MS);
      if (await deps.hasRecent(entry, since)) return;
      await deps.write(entry);
    } catch (err) {
      const reason = err instanceof Error ? `${err.name}: ${err.message}` : "unknown error";
      (deps.logError ?? console.error)(`[admin audit] personal-data view not recorded: ${reason}`);
    }
  });
  return "scheduled";
}

/** Whether request headers mark a Next router prefetch (full or per-segment). */
export function isPrefetchRequest(headers: { get(name: string): string | null }): boolean {
  return (
    headers.get("next-router-prefetch") !== null ||
    headers.get("next-router-segment-prefetch") !== null ||
    // Browser speculative loads (link rel=prefetch / speculation rules).
    headers.get("purpose") === "prefetch" ||
    (headers.get("sec-purpose") ?? "").includes("prefetch")
  );
}

/** Audit-log "Target" text for these rows (search hashes are shortened). */
export function describePiiAuditTarget(row: {
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
}): string | null {
  if (row.action !== PII_AUDIT_ACTIONS.search) return null;
  const count = row.metadata?.resultCount;
  const hash = row.targetId ? `${row.targetId.slice(0, 10)}…` : "—";
  return `${row.targetType ?? "?"} search · ${typeof count === "number" ? count : "?"} results · query hash ${hash}`;
}
