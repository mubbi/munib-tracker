import { afterEach, describe, expect, it, vi } from "vitest";
import { isWeakSessionSecret } from "./env";

/** getAdminEnv() memoises outside development — load a fresh module per case. */
async function freshEnv() {
  vi.resetModules();
  return import("./env");
}

const STRONG = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const PLACEHOLDER = "change-me-to-a-long-random-string-at-least-32-chars";

function stubAuthEnv(secret: string, nodeEnv = "production") {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("DATABASE_URL", "postgresql://localhost:5432/test");
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
  vi.stubEnv("ADMIN_SESSION_SECRET", secret);
}

describe("isWeakSessionSecret", () => {
  it("flags placeholders, short and low-entropy values", () => {
    expect(isWeakSessionSecret(undefined)).toBe(true);
    expect(isWeakSessionSecret(PLACEHOLDER)).toBe(true);
    expect(isWeakSessionSecret("short")).toBe(true);
    expect(isWeakSessionSecret("a".repeat(64))).toBe(true);
    expect(isWeakSessionSecret("abababababababababababababababababab")).toBe(true);
  });

  it("accepts a random hex secret", () => {
    expect(isWeakSessionSecret(STRONG)).toBe(false);
  });
});

describe("session secret enforcement", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses the .env.example placeholder in production", async () => {
    stubAuthEnv(PLACEHOLDER);
    const { requireAdminEnv, isAuthConfigured } = await freshEnv();
    expect(() => requireAdminEnv()).toThrow(/placeholder or too weak/);
    expect(isAuthConfigured()).toBe(false);
  });

  it("allows a strong secret in production", async () => {
    stubAuthEnv(STRONG);
    const { requireAdminEnv, isAuthConfigured } = await freshEnv();
    expect(requireAdminEnv().ADMIN_SESSION_SECRET).toBe(STRONG);
    expect(isAuthConfigured()).toBe(true);
  });

  it("names the failing variables instead of a generic list", async () => {
    stubAuthEnv(PLACEHOLDER);
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    const { authConfigIssues } = await freshEnv();
    expect(authConfigIssues()).toEqual(["ADMIN_SESSION_SECRET (weak)", "GOOGLE_CLIENT_SECRET"]);
  });

  it("reports no issues when everything is set", async () => {
    stubAuthEnv(STRONG);
    const { authConfigIssues } = await freshEnv();
    expect(authConfigIssues()).toEqual([]);
  });

  it("tolerates the placeholder in local development", async () => {
    stubAuthEnv(PLACEHOLDER, "development");
    const { requireAdminEnv } = await freshEnv();
    expect(() => requireAdminEnv()).not.toThrow();
  });
});

describe("CRON_DISABLED", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["1", true],
    ["true", true],
    ["0", false],
    ["", false],
  ])(
    "parses %j as %s (the flag the broadcast cron and dashboard both read)",
    async (raw, expected) => {
      vi.stubEnv("NODE_ENV", "development"); // re-parse on every call
      vi.stubEnv("CRON_DISABLED", raw);
      const { getAdminEnv } = await freshEnv();
      expect(getAdminEnv().CRON_DISABLED).toBe(expected);
    },
  );
});
