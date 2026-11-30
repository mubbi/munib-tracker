import "server-only";
import { randomBytes } from "node:crypto";
import {
  type AdminRole,
  type AdminUser,
  adminSessionsTable,
  adminUsersTable,
} from "@munib-tracker/db/schema";
import { and, eq, gt } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { getDb } from "../db";
import { requireAdminEnv } from "../env";
import { normalizeEmail } from "../utils";

import { isLocalAuthBypassEnabled, requestHostHeaders, SESSION_COOKIE } from "./constants";
import { authCookieAttributes } from "./cookie-options";
import {
  type AdminSessionClaims,
  hashSessionToken,
  isSessionIdle,
  parseSessionClaims,
  SESSION_DAYS,
  SESSION_JWT_ALGORITHMS,
  shouldTouchSession,
} from "./session-claims";

export { SESSION_COOKIE };

export type AdminSessionPayload = {
  sessionId: number;
  adminUserId: number;
  email: string;
  role: AdminRole;
};

const LOCAL_DEV_BYPASS_EMAIL = "local-dev@localhost";

/**
 * Ensure a real allowlisted super_admin exists for local bypass so FK columns
 * (created_by_admin_id, audit) stay valid.
 */
async function getLocalBypassSession(): Promise<AdminSessionPayload> {
  const db = getDb();
  const existing = await lookupAdminByEmail(LOCAL_DEV_BYPASS_EMAIL);
  if (existing) {
    if (!existing.enabled || existing.role !== "super_admin") {
      await db
        .update(adminUsersTable)
        .set({ enabled: true, role: "super_admin", updatedAt: new Date() })
        .where(eq(adminUsersTable.id, existing.id));
    }
    return {
      sessionId: 0,
      adminUserId: existing.id,
      email: LOCAL_DEV_BYPASS_EMAIL,
      role: "super_admin",
    };
  }

  const [row] = await db
    .insert(adminUsersTable)
    .values({
      email: LOCAL_DEV_BYPASS_EMAIL,
      role: "super_admin",
      enabled: true,
    })
    .returning({ id: adminUsersTable.id });
  if (!row) throw new Error("local bypass admin: INSERT … RETURNING returned no row");

  return {
    sessionId: 0,
    adminUserId: row.id,
    email: LOCAL_DEV_BYPASS_EMAIL,
    role: "super_admin",
  };
}

function getSecretKey(): Uint8Array {
  const { ADMIN_SESSION_SECRET } = requireAdminEnv();
  return new TextEncoder().encode(ADMIN_SESSION_SECRET);
}

export async function createAdminSession(
  admin: AdminUser,
  meta: { ipAddress?: string; userAgent?: string },
): Promise<string> {
  const db = getDb();
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);

  const [row] = await db
    .insert(adminSessionsTable)
    .values({
      adminUserId: admin.id,
      tokenHash,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      expiresAt,
      lastUsedAt: new Date(),
    })
    .returning({ id: adminSessionsTable.id });
  if (!row) throw new Error("admin session: INSERT … RETURNING returned no row");

  // `tok` binds the cookie to the random token whose hash lives in admin_sessions:
  // even with ADMIN_SESSION_SECRET leaked, a forged JWT cannot name a live session
  // without that per-session secret (session ids are sequential integers).
  const jwt = await new SignJWT({
    sessionId: row.id,
    adminUserId: admin.id,
    email: admin.email,
    role: admin.role,
    tok: token,
  } satisfies AdminSessionClaims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(getSecretKey());

  return jwt;
}

/** Cookie options for `mt_admin_session` (the OAuth callback sets it on its redirect). */
export function sessionCookieOptions() {
  return { ...authCookieAttributes(), maxAge: SESSION_DAYS * 24 * 60 * 60 };
}

/**
 * Current admin session, memoised per server request with React `cache()`:
 * the dashboard layout and its page both guard on it, and without the memo
 * every render paid the session SELECT + `lastUsedAt` UPDATE twice.
 * (https://nextjs.org/docs/app/getting-started/fetching-data#reusing-data-with-reactcache)
 * Outside a React server render (route handlers) `cache` is a pass-through.
 */
export const getSession = cache(readSession);

async function readSession(): Promise<AdminSessionPayload | null> {
  if (isLocalAuthBypassEnabled(requestHostHeaders(await headers()))) {
    return getLocalBypassSession();
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, getSecretKey(), {
      algorithms: SESSION_JWT_ALGORITHMS,
    });
    const session = parseSessionClaims(payload);
    if (!session) return null;

    const db = getDb();
    const now = new Date();
    // Join admin_users so role + enabled are read LIVE each request — a demoted
    // or disabled admin loses access immediately instead of after the JWT TTL.
    const [row] = await db
      .select({
        id: adminSessionsTable.id,
        email: adminUsersTable.email,
        role: adminUsersTable.role,
        enabled: adminUsersTable.enabled,
        lastUsedAt: adminSessionsTable.lastUsedAt,
        createdAt: adminSessionsTable.createdAt,
      })
      .from(adminSessionsTable)
      .innerJoin(adminUsersTable, eq(adminSessionsTable.adminUserId, adminUsersTable.id))
      .where(
        and(
          eq(adminSessionsTable.id, session.sessionId),
          eq(adminSessionsTable.adminUserId, session.adminUserId),
          eq(adminSessionsTable.tokenHash, hashSessionToken(session.tok)),
          gt(adminSessionsTable.expiresAt, now),
        ),
      )
      .limit(1);

    if (!row?.enabled) return null;
    // Idle timeout: an unattended browser loses the session after 12 h unused.
    if (isSessionIdle(row.lastUsedAt, row.createdAt, now)) return null;

    // Throttled: at most one `last_used_at` write per session per minute.
    if (shouldTouchSession(row.lastUsedAt, now)) {
      await db
        .update(adminSessionsTable)
        .set({ lastUsedAt: now })
        .where(eq(adminSessionsTable.id, session.sessionId));
    }

    return {
      sessionId: session.sessionId,
      adminUserId: session.adminUserId,
      email: row.email,
      role: row.role,
    };
  } catch {
    return null;
  }
}

export async function lookupAdminByEmail(email: string): Promise<AdminUser | null> {
  const db = getDb();
  const normalized = normalizeEmail(email);
  const [row] = await db
    .select()
    .from(adminUsersTable)
    .where(eq(adminUsersTable.email, normalized))
    .limit(1);
  return row ?? null;
}

export async function revokeSession(sessionId: number): Promise<void> {
  if (sessionId <= 0) return;
  const db = getDb();
  await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, sessionId));
}
