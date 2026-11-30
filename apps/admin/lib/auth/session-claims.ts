import { createHash } from "node:crypto";
import type { AdminRole } from "@munib-tracker/db/schema";

/** Pin the JWT algorithm — never let the token header pick it. */
export const SESSION_JWT_ALGORITHMS = ["HS256"];

export type AdminSessionClaims = {
  sessionId: number;
  adminUserId: number;
  email: string;
  role: AdminRole;
  /** Raw per-session random token; its SHA-256 is `admin_sessions.token_hash`. */
  tok: string;
};

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Validate the verified JWT payload shape. Tokens minted before `tok` existed (or
 * any other JWT signed with the same secret, e.g. OAuth state) are rejected.
 */
export function parseSessionClaims(payload: Record<string, unknown>): AdminSessionClaims | null {
  const { sessionId, adminUserId, email, role, tok } = payload;
  if (
    typeof tok !== "string" ||
    !/^[0-9a-f]{64}$/.test(tok) ||
    typeof sessionId !== "number" ||
    !Number.isSafeInteger(sessionId) ||
    sessionId <= 0 ||
    typeof adminUserId !== "number" ||
    !Number.isSafeInteger(adminUserId) ||
    adminUserId <= 0 ||
    typeof email !== "string" ||
    typeof role !== "string"
  ) {
    return null;
  }
  return { sessionId, adminUserId, email, role: role as AdminRole, tok };
}

/** Absolute session lifetime (cookie + `admin_sessions.expires_at`). */
export const SESSION_DAYS = 7;

/** A session unused for this long is rejected (re-sign-in required). */
export const SESSION_IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000;

/** `last_used_at` is written at most this often per session (not on every request). */
export const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;

/** True when the session has been idle past {@link SESSION_IDLE_TIMEOUT_MS}. */
export function isSessionIdle(
  lastUsedAt: Date | null | undefined,
  createdAt: Date | null | undefined,
  now: Date,
): boolean {
  const last = lastUsedAt ?? createdAt;
  if (!last) return true;
  return now.getTime() - last.getTime() > SESSION_IDLE_TIMEOUT_MS;
}

/** True when `last_used_at` is stale enough to be worth an UPDATE. */
export function shouldTouchSession(lastUsedAt: Date | null | undefined, now: Date): boolean {
  if (!lastUsedAt) return true;
  return now.getTime() - lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}
