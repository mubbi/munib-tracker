import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { jwtVerify, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAdminSession,
  getSession,
  lookupAdminByEmail,
  revokeSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "./session";
import {
  hashSessionToken,
  SESSION_DAYS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_TOUCH_INTERVAL_MS,
} from "./session-claims";

const SECRET = "k3y-for-tests-0123456789abcdefghijklmnop";
const NOW = new Date("2026-03-10T12:00:00Z");
const TOK = "0123456789abcdef".repeat(4);

const h = vi.hoisted(() => ({
  db: null as unknown,
  statements: [] as { text: string; params: unknown[] }[],
  answer: (() => undefined) as (text: string, params: unknown[]) => unknown[][] | undefined,
  cookies: {} as Record<string, string>,
  headers: { host: "admin.example.com" } as Record<string, string>,
  adminUrl: "https://admin.example.com",
}));

vi.mock("../db", () => ({ getDb: () => h.db }));
vi.mock("../env", () => ({
  getAdminEnv: () => ({ ADMIN_URL: h.adminUrl }),
  requireAdminEnv: () => ({ ADMIN_SESSION_SECRET: SECRET }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name in h.cookies ? { name, value: h.cookies[name] } : undefined),
  }),
  headers: async () => new Headers(h.headers),
}));

/** node-postgres stand-in: records statements; `h.answer` returns array-mode rows. */
function installFakePg(answer: (text: string, params: unknown[]) => unknown[][] | undefined) {
  h.statements = [];
  h.answer = answer;
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      h.statements.push({ text, params });
      const rows = h.answer(text, params) ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  h.db = drizzle({ client: client as never, schema });
}

/** Postgres `timestamp` driver value (no zone) for `ms` before NOW. */
const pgTime = (msAgo: number) =>
  new Date(NOW.getTime() - msAgo).toISOString().replace("T", " ").replace("Z", "");

async function cookieFor(claims: Record<string, unknown>, secret = SECRET, alg = "HS256") {
  return new SignJWT(claims)
    .setProtectedHeader({ alg })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(new TextEncoder().encode(secret));
}

const CLAIMS = { sessionId: 41, adminUserId: 3, email: "old@example.com", role: "ops", tok: TOK };

/** Session join row: id, email, role, enabled, last_used_at, created_at. */
function sessionRow(
  over: Partial<{ enabled: boolean; lastUsedAgo: number | null; createdAgo: number | null }> = {},
) {
  const { enabled = true, lastUsedAgo = 5 * 60_000, createdAgo = 60 * 60_000 } = over;
  return [
    41,
    "live@example.com",
    "support",
    enabled,
    lastUsedAgo == null ? null : pgTime(lastUsedAgo),
    createdAgo == null ? null : pgTime(createdAgo),
  ];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  h.cookies = {};
  h.headers = { host: "admin.example.com" };
  h.adminUrl = "https://admin.example.com";
  installFakePg(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("getSession — cookie checks", () => {
  it("is null without a session cookie (and touches no database)", async () => {
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(0);
  });

  it("is null for a cookie signed with another secret, another algorithm, or garbage", async () => {
    h.cookies[SESSION_COOKIE] = await cookieFor(CLAIMS, "another-secret-0123456789abcdefghijkl");
    await expect(getSession()).resolves.toBeNull();
    h.cookies[SESSION_COOKIE] = await cookieFor(CLAIMS, SECRET, "HS512");
    await expect(getSession()).resolves.toBeNull();
    h.cookies[SESSION_COOKIE] = "not.a.jwt";
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(0);
  });

  it("is null for a validly signed JWT that is not a session (e.g. OAuth state)", async () => {
    h.cookies[SESSION_COOKIE] = await cookieFor({ purpose: "google_oauth" });
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(0);
  });
});

describe("getSession — live session row", () => {
  beforeEach(async () => {
    h.cookies[SESSION_COOKIE] = await cookieFor(CLAIMS);
  });

  it("returns the live role and email from admin_users, not the ones in the cookie", async () => {
    installFakePg((text) => (text.startsWith("select") ? [sessionRow()] : []));
    await expect(getSession()).resolves.toEqual({
      sessionId: 41,
      adminUserId: 3,
      email: "live@example.com",
      role: "support",
    });
    const select = h.statements[0];
    expect(select?.text).toMatch(
      /from "admin_sessions" inner join "admin_users" on "admin_sessions"\."admin_user_id" = "admin_users"\."id"/,
    );
    expect(select?.text).toContain('"admin_sessions"."expires_at" > $');
    // The per-session secret is matched by its hash, never sent in plaintext.
    expect(select?.params).toEqual(expect.arrayContaining([41, 3, hashSessionToken(TOK)]));
    expect(select?.params).not.toContain(TOK);
  });

  it("is null when the session row is gone, expired or revoked", async () => {
    installFakePg(() => []);
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(1);
  });

  it("is null for a disabled admin", async () => {
    installFakePg(() => [sessionRow({ enabled: false })]);
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(1);
  });

  it("is null once the session has been idle past the timeout (no touch)", async () => {
    installFakePg(() => [sessionRow({ lastUsedAgo: SESSION_IDLE_TIMEOUT_MS + 1 })]);
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(1);
  });

  it("falls back to created_at for a never-used session", async () => {
    installFakePg((text) =>
      text.startsWith("select")
        ? [sessionRow({ lastUsedAgo: null, createdAgo: SESSION_IDLE_TIMEOUT_MS + 1 })]
        : [],
    );
    await expect(getSession()).resolves.toBeNull();

    installFakePg((text) =>
      text.startsWith("select") ? [sessionRow({ lastUsedAgo: null, createdAgo: 1000 })] : [],
    );
    await expect(getSession()).resolves.toMatchObject({ sessionId: 41 });
    // Never touched before → this request writes last_used_at.
    expect(h.statements.map((s) => s.text.split(" ")[0])).toEqual(["select", "update"]);
  });

  it("writes last_used_at at most once per interval", async () => {
    installFakePg((text) =>
      text.startsWith("select")
        ? [sessionRow({ lastUsedAgo: SESSION_TOUCH_INTERVAL_MS - 1000 })]
        : [],
    );
    await expect(getSession()).resolves.not.toBeNull();
    expect(h.statements).toHaveLength(1);

    installFakePg((text) =>
      text.startsWith("select") ? [sessionRow({ lastUsedAgo: SESSION_TOUCH_INTERVAL_MS })] : [],
    );
    await expect(getSession()).resolves.not.toBeNull();
    const touch = h.statements[1];
    expect(touch?.text).toBe(
      'update "admin_sessions" set "last_used_at" = $1 where "admin_sessions"."id" = $2',
    );
    expect(touch?.params?.[1]).toBe(41);
  });

  it("fails closed (null) when the database errors", async () => {
    installFakePg(() => {
      throw new Error("connection terminated");
    });
    await expect(getSession()).resolves.toBeNull();
  });
});

describe("getSession — local dev bypass", () => {
  function enableBypass() {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("ADMIN_DEV_BYPASS_AUTH", "1");
    vi.stubEnv("ADMIN_URL", "http://localhost:3002");
    h.headers = { host: "localhost:3002" };
  }

  /** admin_users row in `select *` order: id, email, role, enabled, created_by_admin_id, created_at, updated_at. */
  const adminRow = (id: number, role: string, enabled: boolean) => [
    id,
    "local-dev@localhost",
    role,
    enabled,
    null,
    pgTime(0),
    pgTime(0),
  ];

  it("returns the existing local super_admin without a cookie", async () => {
    enableBypass();
    installFakePg((text) => (text.startsWith("select") ? [adminRow(5, "super_admin", true)] : []));
    await expect(getSession()).resolves.toEqual({
      sessionId: 0,
      adminUserId: 5,
      email: "local-dev@localhost",
      role: "super_admin",
    });
    expect(h.statements).toHaveLength(1);
  });

  it("re-enables and re-promotes a local admin that was disabled or demoted", async () => {
    enableBypass();
    installFakePg((text) => (text.startsWith("select") ? [adminRow(5, "support", false)] : []));
    await expect(getSession()).resolves.toMatchObject({ adminUserId: 5, role: "super_admin" });
    const update = h.statements[1];
    expect(update?.text).toMatch(
      /^update "admin_users" set "role" = \$1, "enabled" = \$2, "updated_at" = \$3 where "admin_users"\."id" = \$4$/,
    );
    expect(update?.params).toEqual(["super_admin", true, expect.anything(), 5]);
  });

  it("creates the local super_admin on first use", async () => {
    enableBypass();
    installFakePg((text) => (text.startsWith("insert") ? [[12]] : []));
    await expect(getSession()).resolves.toMatchObject({ sessionId: 0, adminUserId: 12 });
    expect(h.statements[1]?.text).toMatch(/^insert into "admin_users"/);
    expect(h.statements[1]?.params).toEqual(
      expect.arrayContaining(["local-dev@localhost", "super_admin", true]),
    );
  });

  it("throws when the insert returns no row", async () => {
    enableBypass();
    installFakePg(() => []);
    await expect(getSession()).rejects.toThrow(/RETURNING returned no row/);
  });

  it("never applies to a request arriving on a non-loopback host", async () => {
    enableBypass();
    h.headers = { host: "localhost:3002", "x-forwarded-host": "abc.ngrok-free.app" };
    await expect(getSession()).resolves.toBeNull();
    expect(h.statements).toHaveLength(0);
  });
});

describe("createAdminSession", () => {
  const admin = {
    id: 3,
    email: "ops@example.com",
    role: "ops",
    enabled: true,
  } as schema.AdminUser;

  it("stores only the token hash and binds the cookie JWT to that session", async () => {
    installFakePg(() => [[77]]);
    const jwt = await createAdminSession(admin, { ipAddress: "203.0.113.4", userAgent: "UA" });

    const { payload, protectedHeader } = await jwtVerify(jwt, new TextEncoder().encode(SECRET));
    expect(protectedHeader.alg).toBe("HS256");
    expect(payload).toMatchObject({
      sessionId: 77,
      adminUserId: 3,
      email: "ops@example.com",
      role: "ops",
    });
    expect(payload.exp).toBe(NOW.getTime() / 1000 + SESSION_DAYS * 86400);
    const tok = String(payload.tok);
    expect(tok).toMatch(/^[0-9a-f]{64}$/);

    const insert = h.statements[0];
    expect(insert?.text).toMatch(/^insert into "admin_sessions"/);
    expect(insert?.params).toContain(hashSessionToken(tok));
    expect(insert?.params).not.toContain(tok);
    expect(insert?.params).toEqual(expect.arrayContaining([3, "203.0.113.4", "UA"]));
  });

  it("stores null meta when the request has none, and mints a fresh token each time", async () => {
    installFakePg(() => [[78]]);
    const a = await createAdminSession(admin, {});
    const b = await createAdminSession(admin, {});
    expect(a).not.toBe(b);
    expect(h.statements[0]?.params).toEqual(expect.arrayContaining([null]));
  });

  it("throws when the insert returns no row", async () => {
    installFakePg(() => []);
    await expect(createAdminSession(admin, {})).rejects.toThrow(/RETURNING returned no row/);
  });
});

describe("session cookie + lookups", () => {
  it("marks the cookie Secure only for an https admin URL", () => {
    expect(sessionCookieOptions()).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DAYS * 24 * 60 * 60,
    });
    // Plain-http loopback drops Secure only in local development.
    h.adminUrl = "http://localhost:3002";
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieOptions().secure).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieOptions().secure).toBe(true);
    vi.unstubAllEnvs();
  });

  it("looks admins up by normalised email", async () => {
    installFakePg(() => []);
    await expect(lookupAdminByEmail("  Ops@Example.COM ")).resolves.toBeNull();
    expect(h.statements[0]?.params).toEqual(["ops@example.com", 1]);
  });

  it("revokes a real session by id and ignores the synthetic bypass session", async () => {
    await revokeSession(0);
    expect(h.statements).toHaveLength(0);
    await revokeSession(41);
    expect(h.statements[0]?.text).toBe(
      'delete from "admin_sessions" where "admin_sessions"."id" = $1',
    );
    expect(h.statements[0]?.params).toEqual([41]);
  });
});
