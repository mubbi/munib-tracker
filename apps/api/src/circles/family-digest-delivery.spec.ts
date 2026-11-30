import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CircleDailySignalEntity,
  InAppNotificationEntity,
  PushTokenEntity,
} from "../database/entities";
import {
  BED_TIMEOUT_MS,
  birthYearForAge,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  type UserActor,
} from "../test-support/circles";
import { buildFakeRedis, type FakeRedis } from "../test-support/redis";
import { CirclePushService } from "./circle-push.service";
import {
  FAMILY_DIGEST_PUSH_RETRY_WINDOW_MS,
  FAMILY_DIGEST_RUN_INTERVAL_MS,
  FamilyDigestService,
} from "./family-digest.service";

const getRedisClient = vi.fn((): FakeRedis | null => null);
vi.mock("../redis/redisClient", () => ({
  getRedisClient: () => getRedisClient(),
}));

const CONSENT = { parentalConsent: true, consentPolicyVersion: "2026-11" } as const;
/** Friday 19:00 UTC → ISO week 2026-W48. */
const DUE = new Date("2026-11-27T19:00:00Z");
const ALL = { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true };
const MINUTE = 60_000;

/**
 * Durable family digest delivery: the push for an inserted inbox row survives a
 * crash between insert and push (`pushedAt` receipt + retry pass), is never
 * repeated once stamped, and the 15-minute pass throttle holds across
 * instances (Redis lock on the time bucket).
 */
describe("family digest push delivery", () => {
  let bed: CirclesTestBed;
  let owner: UserActor;
  let coParent: UserActor;
  let familyId: string;

  beforeEach(async () => {
    getRedisClient.mockReturnValue(null);
    bed = await createCirclesTestBed();
    owner = await bed.user();
    coParent = await bed.user();
    const family = await circleWithMembers(bed, "family", owner, [
      { actor: coParent, role: "parent" },
    ]);
    familyId = family.id;
    const child = await bed.children.create(owner, familyId, {
      nickname: "Ali",
      birthYear: birthYearForAge(9),
      ...CONSENT,
    });
    await bed.dataSource.getRepository(CircleDailySignalEntity).save({
      circleId: familyId,
      memberId: child.id,
      date: "2026-11-23",
      kind: "fard_status",
      value: ALL,
    });
    for (const [user, token] of [
      [owner, "ExponentPushToken[dg-owner]"],
      [coParent, "ExponentPushToken[dg-co]"],
    ] as const) {
      await bed.dataSource
        .getRepository(PushTokenEntity)
        .save({ userId: user.userId, token, platform: "expo", locale: "en" });
    }
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    vi.restoreAllMocks();
    await bed.close();
  });

  const rows = () =>
    bed.dataSource
      .getRepository(InAppNotificationEntity)
      .find({ where: { kind: "circle" }, order: { id: "ASC" } });
  const pushCount = () => bed.pushSends.flatMap((send) => send.items).length;
  /** Pretend the rows were written `minutesAgo` before `at` (the retry window is relative). */
  const ageRows = async (at: Date, minutesAgo: number) =>
    bed.dataSource
      .getRepository(InAppNotificationEntity)
      .update({ kind: "circle" }, { createdAt: new Date(at.getTime() - minutesAgo * MINUTE) });

  it("stamps pushedAt on the rows it pushed", async () => {
    await expect(bed.familyDigest.run(DUE)).resolves.toMatchObject({ delivered: 2 });

    expect(pushCount()).toBe(2);
    expect((await rows()).map((row) => row.pushedAt)).toEqual([DUE, DUE]);
  });

  it("pushes rows a crashed pass left unpushed on the next pass, exactly once", async () => {
    // The process dies after the inbox insert, before the push.
    vi.spyOn(bed.module.get(CirclePushService), "deliverFamilyDigest").mockRejectedValueOnce(
      new Error("killed"),
    );
    await expect(bed.familyDigest.run(DUE)).rejects.toThrow("killed");
    expect(pushCount()).toBe(0);
    expect((await rows()).map((row) => row.pushedAt)).toEqual([null, null]);

    const next = new Date(DUE.getTime() + FAMILY_DIGEST_RUN_INTERVAL_MS);
    await ageRows(next, 15);
    await bed.familyDigest.maybeRun(next);

    expect(pushCount()).toBe(2);
    expect((await rows()).every((row) => row.pushedAt?.getTime() === next.getTime())).toBe(true);
    // The weekly pass itself writes nothing new (the rows exist) and a later
    // pass finds nothing left to push.
    const later = new Date(next.getTime() + FAMILY_DIGEST_RUN_INTERVAL_MS);
    await bed.familyDigest.maybeRun(later);
    expect(pushCount()).toBe(2);
    expect(await rows()).toHaveLength(2);
  });

  it("never pushes unpushed rows that are too old or still being pushed", async () => {
    vi.spyOn(bed.module.get(CirclePushService), "deliverFamilyDigest").mockRejectedValueOnce(
      new Error("killed"),
    );
    await expect(bed.familyDigest.run(DUE)).rejects.toThrow("killed");
    const service = bed.familyDigest;

    await ageRows(DUE, FAMILY_DIGEST_PUSH_RETRY_WINDOW_MS / MINUTE + 5);
    await expect(service.pushUnpushed(DUE)).resolves.toBe(0);
    await ageRows(DUE, 0.5);
    await expect(service.pushUnpushed(DUE)).resolves.toBe(0);
    expect(pushCount()).toBe(0);

    await ageRows(DUE, 30);
    await expect(service.pushUnpushed(DUE)).resolves.toBe(2);
    expect(pushCount()).toBe(2);
  });

  it("runs one pass per 15-minute window across two instances (Redis lock)", async () => {
    const held = new Set<string>();
    getRedisClient.mockReturnValue(
      buildFakeRedis({
        set: vi.fn(async (key: string, _value: string, options?: { NX?: boolean }) => {
          if (options?.NX && held.has(key)) return null;
          held.add(key);
          return "OK";
        }),
      }),
    );
    const push = bed.module.get(CirclePushService);
    const first = new FamilyDigestService(bed.dataSource, push);
    const second = new FamilyDigestService(bed.dataSource, push);
    const runFirst = vi.spyOn(first, "run");
    const runSecond = vi.spyOn(second, "run");

    await first.maybeRun(DUE);
    await second.maybeRun(new Date(DUE.getTime() + MINUTE));

    expect(runFirst).toHaveBeenCalledTimes(1);
    expect(runSecond).not.toHaveBeenCalled();
    expect(pushCount()).toBe(2);

    // The next window is open to whichever instance ticks first.
    await second.maybeRun(new Date(DUE.getTime() + FAMILY_DIGEST_RUN_INTERVAL_MS));
    expect(runSecond).toHaveBeenCalledTimes(1);
    expect(pushCount()).toBe(2);
  });

  it("falls back to the per-process throttle without Redis", async () => {
    const run = vi.spyOn(bed.familyDigest, "run");
    await bed.familyDigest.maybeRun(DUE);
    await bed.familyDigest.maybeRun(new Date(DUE.getTime() + MINUTE));
    expect(run).toHaveBeenCalledTimes(1);
  });
});
