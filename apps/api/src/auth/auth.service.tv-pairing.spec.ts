import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { getRedisClient } from "../redis/redisClient";
import { buildFakeRedis } from "../test-support/redis";
import { AuthService } from "./auth.service";
import { resetAuthRateLimits } from "./auth-rate-limit";
import { AuthProvider } from "./dto/auth.dto";
import { resetTvPairingMemory, TV_PAIRING_READY_TTL_MS } from "./tv-pairing-store";

vi.mock("../redis/redisClient", () => ({ getRedisClient: vi.fn() }));

/**
 * A Redis double with real key/value state, so the TV pairing flow runs through
 * the shared-store branches (`GET` on load, `GETDEL` on collect) the way two API
 * instances would share it. INCR always answers 1: rate limits never trip here.
 */
function statefulRedis() {
  const store = new Map<string, string>();
  const redis = buildFakeRedis({
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, options?: { NX?: boolean }) => {
      if (options?.NX && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    }),
    del: vi.fn(async (key: string) => Number(store.delete(key))),
  });
  const getDel = vi.fn(async (key: string) => {
    const value = store.get(key) ?? null;
    store.delete(key);
    return value;
  });
  return { store, redis: { ...redis, getDel } };
}

type StatefulRedis = ReturnType<typeof statefulRedis>;

async function setup() {
  const shared = statefulRedis();
  vi.mocked(getRedisClient).mockReturnValue(shared.redis as never);
  const module = await createAuthTestingModule();
  const service = module.get(AuthService);
  const phone = await service.completeOAuth(AuthProvider.Google, { code: "c" });
  const pairKey = (code: string) =>
    [...shared.store.keys()].find((key) => key.endsWith(`:tv-pair:${code}`));
  return { service, phone, ...shared, pairKey };
}

/** Starts a secret-protected pairing and claims it from the signed-in phone. */
async function claimedPairing(ctx: Awaited<ReturnType<typeof setup>>) {
  const created = await ctx.service.createTvPairing("1.1.1.1", { pollSecret: true });
  await ctx.service.claimTvPairing(ctx.phone.accessToken, created.code);
  return { code: created.code, pollSecret: created.pollSecret as string };
}

function readRecord(shared: StatefulRedis, key: string | undefined) {
  return key ? JSON.parse(shared.store.get(key) ?? "null") : null;
}

describe("AuthService TV pairing over a shared Redis store (API-SEC-1)", () => {
  beforeEach(() => {
    resetTvPairingMemory();
    resetAuthRateLimits();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mirrors the pairing to Redis with only the hash of the poll secret", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);

    const key = ctx.pairKey(code);
    expect(key).toBeDefined();
    const raw = ctx.store.get(key as string) as string;
    expect(raw).not.toContain(pollSecret);
    expect(JSON.parse(raw)).toMatchObject({
      status: "ready",
      pollSecretHash: createHash("sha256").update(pollSecret, "utf8").digest("hex"),
    });
    // The ready record (live tokens) is kept only briefly.
    expect(ctx.redis.set).toHaveBeenLastCalledWith(key, raw, {
      EX: TV_PAIRING_READY_TTL_MS / 1000,
    });
  });

  it.each([
    ["a code-only poll", undefined],
    ["a wrong secret", "not-the-secret"],
    ["a blank secret", "   "],
    ["the stored hash presented as the secret", "HASH"],
  ])("answers %s with expired and leaves the session in Redis", async (_label, presented) => {
    const ctx = await setup();
    const { code } = await claimedPairing(ctx);
    const key = ctx.pairKey(code);
    const before = ctx.store.get(key as string);
    const secret = presented === "HASH" ? readRecord(ctx, key).pollSecretHash : presented;

    await expect(ctx.service.pollTvPairing(code, "9.9.9.9", secret)).resolves.toEqual({
      status: "expired",
    });

    expect(ctx.redis.getDel).not.toHaveBeenCalled();
    expect(ctx.store.get(key as string)).toBe(before);
  });

  it("hands the session to the TV that presents the secret, exactly once (GETDEL)", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);
    const key = ctx.pairKey(code);

    const ready = await ctx.service.pollTvPairing(code, "1.1.1.1", ` ${pollSecret} `);

    expect(ready.status).toBe("ready");
    expect(ready.session?.userId).toBe(ctx.phone.userId);
    expect(ctx.redis.getDel).toHaveBeenCalledTimes(1);
    expect(ctx.redis.getDel).toHaveBeenCalledWith(key);
    expect(ctx.store.has(key as string)).toBe(false);
    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
      status: "expired",
    });
  });

  it("lets another instance (empty memory) collect the session from Redis", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);
    // The TV's poll lands on an instance that never saw the pairing.
    resetTvPairingMemory();

    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toMatchObject({
      status: "ready",
      session: { userId: ctx.phone.userId },
    });
  });

  it("does not let a stale in-memory copy win after another instance collected it", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);
    // Another instance's GETDEL already took the session; this instance still
    // holds its own in-memory copy of the ready record.
    ctx.store.delete(ctx.pairKey(code) as string);

    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
      status: "expired",
    });
    expect(ctx.redis.getDel).toHaveBeenCalledTimes(1);
  });

  it("refuses a collected record whose secret no longer matches the poll", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);
    const key = ctx.pairKey(code) as string;
    const record = readRecord(ctx, key);
    // The record is replaced between the read and the atomic take.
    ctx.redis.getDel.mockImplementationOnce(async () =>
      JSON.stringify({ ...record, pollSecretHash: "0".repeat(64) }),
    );

    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
      status: "expired",
    });
  });

  it("reports a pending secret-protected pairing only to the TV holding the secret", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await ctx.service.createTvPairing("1.1.1.1", {
      pollSecret: true,
    });
    resetTvPairingMemory();

    await expect(ctx.service.pollTvPairing(code)).resolves.toEqual({ status: "expired" });
    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
      status: "pending",
    });
    expect(ctx.redis.getDel).not.toHaveBeenCalled();
  });

  it("falls back to the in-memory copy, secret check included, when Redis fails", async () => {
    const ctx = await setup();
    const { code, pollSecret } = await claimedPairing(ctx);
    ctx.redis.get.mockRejectedValue(new Error("redis down"));
    ctx.redis.getDel.mockRejectedValue(new Error("redis down"));

    await expect(ctx.service.pollTvPairing(code, "9.9.9.9", "wrong")).resolves.toEqual({
      status: "expired",
    });
    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toMatchObject({
      status: "ready",
    });
    await expect(ctx.service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
      status: "expired",
    });
  });

  it("lets one of two instances win a concurrent claim (Redis SET NX)", async () => {
    const ctx = await setup();
    const created = await ctx.service.createTvPairing("1.1.1.1", { pollSecret: true });
    // Two instances: neither has the other's in-memory state.
    const claim = async () => {
      resetTvPairingMemory();
      return ctx.service.claimTvPairing(ctx.phone.accessToken, created.code);
    };
    const results = await Promise.allSettled([claim(), claim()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [loser] = results.filter((r) => r.status === "rejected");
    expect((loser as PromiseRejectedResult).reason).toMatchObject({
      message: "Pairing code already claimed",
    });
    const claimKey = [...ctx.store.keys()].find((key) =>
      key.endsWith(`:tv-pair-claim:${created.code}`),
    );
    expect(claimKey).toBeDefined();
  });

  it("rejects a second claim of a pairing already ready in Redis", async () => {
    const ctx = await setup();
    const { code } = await claimedPairing(ctx);
    resetTvPairingMemory();

    await expect(ctx.service.claimTvPairing(ctx.phone.accessToken, code)).rejects.toThrow(
      "Pairing code already claimed",
    );
  });
});
