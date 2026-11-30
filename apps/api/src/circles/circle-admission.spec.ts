import { ConflictException } from "@nestjs/common";
import { type EntityManager, IsNull, QueryFailedError } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CircleEntity, CircleInviteEntity, CircleMemberEntity } from "../database/entities";
import {
  BED_TIMEOUT_MS,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  type UserActor,
} from "../test-support/circles";

type TransactionFn = (manager: EntityManager) => Promise<unknown>;

/**
 * DB-7: member caps are enforced inside the join transaction. The races are
 * reproduced deterministically by committing the competing write right before
 * `admitMember`'s transaction starts — exactly the window in which the old
 * code (counts read outside the transaction) let a circle overfill.
 */
describe("circle admission caps (DB-7)", () => {
  let bed: CirclesTestBed;

  beforeEach(async () => {
    bed = await createCirclesTestBed();
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    vi.restoreAllMocks();
    await bed.close();
  });

  /** Runs `before` (committed) right before the next `dataSource.transaction`. */
  function raceBeforeNextTransaction(before: () => Promise<unknown>) {
    const original = bed.dataSource.transaction.bind(bed.dataSource) as (
      fn: TransactionFn,
    ) => Promise<unknown>;
    return vi.spyOn(bed.dataSource, "transaction").mockImplementationOnce((async (
      fn: TransactionFn,
    ) => {
      await before();
      return original(fn);
    }) as never);
  }

  const activeMembers = (circleId: string) =>
    bed.dataSource
      .getRepository(CircleMemberEntity)
      .count({ where: { circleId, leftAt: IsNull() } });

  async function fullPartnerCircleMinusOne() {
    const owner = await bed.user();
    const others = await Promise.all([1, 2, 3].map(() => bed.user()));
    const circle = await circleWithMembers(
      bed,
      "partner",
      owner,
      others.map((actor) => ({ actor })),
    );
    return { owner, circle };
  }

  async function admitDirectly(circleId: string, user: UserActor) {
    await bed.dataSource.getRepository(CircleMemberEntity).save({
      circleId,
      memberId: user.userId,
      memberKind: "user",
      role: "member",
      displayName: null,
      shareScope: {},
      joinedAt: new Date(),
      leftAt: null,
    });
  }

  it("rejects a join that a concurrent admission made overfull, without using the invite", async () => {
    const { owner, circle } = await fullPartnerCircleMinusOne();
    const competitor = await bed.user();
    const joiner = await bed.user();
    const invite = await bed.circles.createInvite(owner, circle.id, {});
    // Another invite / nearby approval fills the last seat in the meantime.
    raceBeforeNextTransaction(() => admitDirectly(circle.id, competitor));

    await expect(bed.circles.join(joiner, { code: invite.code })).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(await activeMembers(circle.id)).toBe(5);
    const stored = await bed.dataSource
      .getRepository(CircleInviteEntity)
      .findOneByOrFail({ id: invite.id });
    expect(stored.uses).toBe(0);
  });

  it("treats a racing double-join by the same user as already a member", async () => {
    const { owner, circle } = await fullPartnerCircleMinusOne();
    const joiner = await bed.user();
    const invite = await bed.circles.createInvite(owner, circle.id, {});
    raceBeforeNextTransaction(() => admitDirectly(circle.id, joiner));

    await expect(bed.circles.join(joiner, { code: invite.code })).resolves.toMatchObject({
      id: circle.id,
    });
    expect(await activeMembers(circle.id)).toBe(5);
    const stored = await bed.dataSource
      .getRepository(CircleInviteEntity)
      .findOneByOrFail({ id: invite.id });
    expect(stored.uses).toBe(0);
  });

  it("maps a primary-key violation from a concurrent double-join to 'already a member'", async () => {
    const { circle } = await fullPartnerCircleMinusOne();
    const joiner = await bed.user();
    const circleRow = await bed.dataSource
      .getRepository(CircleEntity)
      .findOneByOrFail({ id: circle.id });
    vi.spyOn(bed.dataSource, "transaction").mockRejectedValueOnce(
      new QueryFailedError(
        "INSERT",
        [],
        Object.assign(new Error("UNIQUE constraint failed: circle_members.circleId"), {
          code: "SQLITE_CONSTRAINT_PRIMARYKEY",
        }),
      ),
    );

    await expect(
      bed.circles.admitMember(circleRow, joiner as never, "member", null, async () => undefined),
    ).resolves.toBe(false);
  });

  it("propagates other transaction errors", async () => {
    const { circle } = await fullPartnerCircleMinusOne();
    const joiner = await bed.user();
    const circleRow = await bed.dataSource
      .getRepository(CircleEntity)
      .findOneByOrFail({ id: circle.id });
    const boom = new Error("connection reset");
    vi.spyOn(bed.dataSource, "transaction").mockRejectedValueOnce(boom);

    await expect(
      bed.circles.admitMember(circleRow, joiner as never, "member", null, async () => undefined),
    ).rejects.toBe(boom);
  });

  it("locks the circle row, then the user row, before counting on Postgres", async () => {
    const { owner, circle } = await fullPartnerCircleMinusOne();
    const joiner = await bed.user();
    const invite = await bed.circles.createInvite(owner, circle.id, {});
    const log: string[] = [];
    const original = bed.dataSource.transaction.bind(bed.dataSource) as (
      fn: TransactionFn,
    ) => Promise<unknown>;
    vi.spyOn(bed.dataSource, "transaction").mockImplementationOnce((async (fn: TransactionFn) =>
      original((manager) => {
        // Only `connection.options.type` and `query` look like Postgres; every
        // other member is bound to the real SQLite manager.
        const asPostgres = new Proxy(manager, {
          get(target, prop) {
            if (prop === "connection") return { options: { type: "postgres" } };
            if (prop === "query") {
              return async (sql: string, params: unknown[]) => {
                log.push(`${sql} ${JSON.stringify(params)}`);
                return [];
              };
            }
            if (prop === "getRepository") {
              return (entity: never) => {
                const repo = target.getRepository(entity);
                return new Proxy(repo, {
                  get(r, key) {
                    if (key === "count") {
                      return (...args: unknown[]) => {
                        log.push("count");
                        return (r.count as (...a: unknown[]) => unknown).apply(r, args);
                      };
                    }
                    const value = Reflect.get(r, key, r);
                    return typeof value === "function" ? value.bind(r) : value;
                  },
                });
              };
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        return fn(asPostgres);
      })) as never);

    await bed.circles.join(joiner, { code: invite.code });

    expect(log[0]).toBe(
      `SELECT "id" FROM "circles" WHERE "id" = $1 FOR UPDATE ${JSON.stringify([circle.id])}`,
    );
    expect(log[1]).toBe(
      `SELECT "id" FROM "users" WHERE "id" = $1 FOR UPDATE ${JSON.stringify([joiner.userId])}`,
    );
    expect(log.slice(2)).toEqual(["count", "count"]);
  });
});
