import { HttpException, HttpStatus, PayloadTooLargeException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { RateLimitExceededException, resetMemoryRateLimits } from "../common/durable-rate-limit";
import { SyncRecordEntity } from "../database/entities";
import type { SyncRecordDto } from "./dto/sync.dto";
import { resetSyncUsageCache, SyncService } from "./sync.service";

// The real limits are sized so a real account never meets them (1,000,000 rows,
// 512 MiB, 600 requests a minute). Shrunk here so the rejections are testable.
vi.mock("./sync.limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sync.limits")>()),
  MAX_SYNC_RECORDS_PER_USER: 5,
  MAX_SYNC_BYTES_PER_USER: 2_000,
  SYNC_PULL_PAGE_BYTES: 300,
  SYNC_RATE_LIMITS: [
    { window: "minute", limit: 4, windowMs: 60_000 },
    { window: "hour", limit: 6, windowMs: 60 * 60_000 },
  ],
}));

const AT = "2026-01-01T00:00:00.000Z";

function records(count: number, extra: Partial<SyncRecordDto> = {}, prefix = "r"): SyncRecordDto[] {
  return Array.from({ length: count }, (_, index) => ({
    entity: "zikr_progress" as const,
    id: `${prefix}${index}`,
    data: { count: index },
    updatedAt: AT,
    ...extra,
  }));
}

describe("SyncService limits (API-SEC-3)", () => {
  let authService: AuthService;
  let syncService: SyncService;
  let dataSource: DataSource;

  const signIn = (provider = AuthProvider.Google) =>
    authService.completeOAuth(provider, { code: "oauth-code" });
  const stored = (userId: string) =>
    dataSource.getRepository(SyncRecordEntity).find({ where: { userId } });

  beforeEach(async () => {
    resetMemoryRateLimits();
    resetSyncUsageCache();
    const module = await createAuthTestingModule([SyncService]);
    authService = module.get(AuthService);
    syncService = module.get(SyncService);
    dataSource = module.get(DataSource);
  });

  describe("rate limit", () => {
    it("answers 429 once a user is over the push limit, without writing", async () => {
      const session = await signIn();
      for (let call = 0; call < 4; call += 1) {
        await syncService.push(session.accessToken, { changes: [] });
      }

      const blocked = syncService.push(session.accessToken, { changes: records(1) });

      await expect(blocked).rejects.toBeInstanceOf(HttpException);
      await expect(blocked).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
      await expect(stored(session.userId)).resolves.toHaveLength(0);
    });

    it("tells the client how long to wait (Retry-After) on a sync 429", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date("2026-06-01T00:00:00.000Z"));
        const session = await signIn();
        for (let call = 0; call < 4; call += 1) await syncService.pull(session.accessToken);

        vi.setSystemTime(new Date("2026-06-01T00:00:20.000Z"));
        const error = await syncService.pull(session.accessToken).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(RateLimitExceededException);
        const { retryAfterSeconds } = error as RateLimitExceededException;
        // The minute window (mocked to 4 calls) refused the call 20 s in:
        // 40 s until it frees up.
        expect(retryAfterSeconds).toBe(40);
      } finally {
        vi.useRealTimers();
      }
    });

    it("answers 429 once a user is over the pull limit", async () => {
      const session = await signIn();
      for (let call = 0; call < 4; call += 1) await syncService.pull(session.accessToken);

      await expect(syncService.pull(session.accessToken)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });

    it("counts push and pull separately, and each user on their own", async () => {
      const first = await signIn();
      const second = await signIn(AuthProvider.Facebook);
      for (let call = 0; call < 4; call += 1) await syncService.pull(first.accessToken);
      await expect(syncService.pull(first.accessToken)).rejects.toMatchObject({ status: 429 });

      await expect(syncService.push(first.accessToken, { changes: [] })).resolves.toBeDefined();
      await expect(syncService.pull(second.accessToken)).resolves.toBeDefined();
    });

    it("applies the longer window too", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date("2026-06-01T00:00:00.000Z"));
        const session = await signIn();
        const pull = () => syncService.pull(session.accessToken);
        for (let call = 0; call < 4; call += 1) await pull();
        // A new minute: the minute window is fresh, the hour window is not.
        vi.setSystemTime(new Date("2026-06-01T00:02:00.000Z"));
        await pull();
        await pull();
        await expect(pull()).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
      } finally {
        vi.useRealTimers();
      }
    });

    it("limits guests' requests no differently: they are refused before the limiter", async () => {
      const guest = await authService.createGuestSession({});
      for (let call = 0; call < 6; call += 1) {
        await expect(syncService.pull(guest.accessToken)).rejects.toMatchObject({ status: 403 });
      }
    });
  });

  describe("record quota", () => {
    it("rejects a push that would take the account over its record quota, atomically", async () => {
      const session = await signIn();
      await syncService.push(session.accessToken, { changes: records(4) });

      const over = syncService.push(session.accessToken, { changes: records(2, {}, "extra") });

      await expect(over).rejects.toBeInstanceOf(PayloadTooLargeException);
      await expect(over).rejects.toThrow("Cloud sync storage quota exceeded");
      // Nothing of the rejected batch was kept.
      expect((await stored(session.userId)).map((row) => row.recordId).sort()).toEqual([
        "r0",
        "r1",
        "r2",
        "r3",
      ]);
    });

    it("allows exactly the quota", async () => {
      const session = await signIn();
      await expect(
        syncService.push(session.accessToken, { changes: records(5) }),
      ).resolves.toMatchObject({ accepted: 5 });
    });

    it("still accepts edits and deletions of existing records at the quota", async () => {
      const session = await signIn();
      await syncService.push(session.accessToken, { changes: records(5) });

      const later = "2026-01-02T00:00:00.000Z";
      const response = await syncService.push(session.accessToken, {
        changes: [
          ...records(4, { updatedAt: later, data: { count: 100 } }),
          { ...(records(5)[4] as SyncRecordDto), updatedAt: later, deletedAt: later },
        ],
      });

      expect(response).toMatchObject({ accepted: 5, conflicts: [] });
      const rows = await stored(session.userId);
      expect(rows).toHaveLength(5);
      expect(rows.filter((row) => row.deletedAt != null)).toHaveLength(1);
    });

    it("does not count conflicts or skipped records as growth", async () => {
      const session = await signIn();
      await syncService.push(session.accessToken, { changes: records(5) });

      // Older versions of stored records (conflicts) plus an unparseable one.
      const response = await syncService.push(session.accessToken, {
        changes: [
          ...records(5, { updatedAt: "2025-01-01T00:00:00.000Z" }),
          { ...(records(1, {}, "bad")[0] as SyncRecordDto), updatedAt: "not-a-date" },
        ],
      });

      expect(response.conflicts).toHaveLength(5);
      expect(response.accepted).toBe(1);
    });

    it("keeps one account's quota separate from another's", async () => {
      const first = await signIn();
      const second = await signIn(AuthProvider.Facebook);
      await syncService.push(first.accessToken, { changes: records(5) });

      await expect(
        syncService.push(second.accessToken, { changes: records(5) }),
      ).resolves.toMatchObject({ accepted: 5 });
    });

    it("re-reads usage instead of trusting a cached estimate before rejecting", async () => {
      const session = await signIn();
      await syncService.push(session.accessToken, { changes: records(4) });
      // Rows removed behind the cache's back (e.g. a retired entity dropped).
      await dataSource.getRepository(SyncRecordEntity).delete({ userId: session.userId });

      await expect(
        syncService.push(session.accessToken, { changes: records(5, {}, "fresh") }),
      ).resolves.toMatchObject({ accepted: 5 });
    });
  });

  describe("storage quota", () => {
    it("rejects a push that would take the account over its byte quota", async () => {
      const session = await signIn();
      const blob = (id: string, size: number): SyncRecordDto => ({
        entity: "fasting",
        id,
        data: { value: "x".repeat(size) },
        updatedAt: AT,
      });
      await syncService.push(session.accessToken, { changes: [blob("a", 1_500)] });

      await expect(
        syncService.push(session.accessToken, { changes: [blob("b", 1_000)] }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
      expect((await stored(session.userId)).map((row) => row.recordId)).toEqual(["a"]);

      // Shrinking the existing record is always allowed, and frees the room.
      await syncService.push(session.accessToken, {
        changes: [{ ...blob("a", 100), updatedAt: "2026-01-02T00:00:00.000Z" }],
      });
      await expect(
        syncService.push(session.accessToken, { changes: [blob("b", 1_000)] }),
      ).resolves.toMatchObject({ accepted: 1 });
    });
  });

  describe("page size", () => {
    it("cuts a page at the byte budget but always returns at least one record", async () => {
      const session = await signIn();
      await syncService.push(session.accessToken, {
        changes: ["a", "b", "c"].map((id) => ({
          entity: "fasting" as const,
          id,
          data: { value: "x".repeat(400) },
          updatedAt: AT,
        })),
      });

      const sizes: number[] = [];
      let cursor: string | undefined;
      do {
        const page = await syncService.pull(session.accessToken, undefined, { limit: 100, cursor });
        sizes.push(page.changes.length);
        cursor = page.nextCursor;
      } while (cursor);

      // Each record alone is over the (mocked) 300-byte page budget.
      expect(sizes).toEqual([1, 1, 1]);
    });
  });
});
