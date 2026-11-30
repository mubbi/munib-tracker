import {
  CIRCLE_MEMBERSHIP_PUSH_COPY,
  type CircleMembershipEventType,
} from "@munib-tracker/shared/circles/push";
import { type INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { type EntityManager, IsNull } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { SafeExceptionFilter } from "../common/safe-exception.filter";
import {
  CircleEntity,
  CircleMemberEntity,
  CircleOwnershipTransferEntity,
  InAppNotificationEntity,
  PushTokenEntity,
  SyncRecordEntity,
} from "../database/entities";
import {
  BED_TIMEOUT_MS,
  birthYearForAge,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  memberIdIn,
  type UserActor,
} from "../test-support/circles";
import type { CircleActor } from "./circle-auth";
import { purgeUserCircleData } from "./circle-lifecycle";
import { CirclesController } from "./circles.controller";
import { OWNERSHIP_TRANSFERS_PER_DAY } from "./circles.service";

const CONSENT = { parentalConsent: true, consentPolicyVersion: "2026-11" } as const;
const KHATM_ID = "00000000-0000-4000-8000-00000000bbbb";

/** Resolves with the thrown HttpException's status + body (or fails the test). */
async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e as { getStatus(): number; getResponse(): unknown },
  );
  return { status: error.getStatus(), body: error.getResponse() };
}

const coded = (status: number, message: string, code: string, error: string) => ({
  status,
  body: { statusCode: status, message, error, code },
});

describe("circle ownership transfer, membership events and NOT_A_MEMBER", () => {
  let bed: CirclesTestBed;

  beforeEach(async () => {
    bed = await createCirclesTestBed({ controllers: [CirclesController] });
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    vi.restoreAllMocks();
    await bed.close();
  });

  const transfers = () => bed.dataSource.getRepository(CircleOwnershipTransferEntity);
  const roleOf = async (circleId: string, user: UserActor) =>
    (
      await bed.dataSource
        .getRepository(CircleMemberEntity)
        .findOne({ where: { circleId, memberId: user.userId, leftAt: IsNull() } })
    )?.role ?? null;
  const ownerIdOf = async (circleId: string) =>
    (await bed.dataSource.getRepository(CircleEntity).findOneByOrFail({ id: circleId })).ownerId;
  const owners = async (circleId: string) =>
    bed.dataSource
      .getRepository(CircleMemberEntity)
      .count({ where: { circleId, role: "owner", leftAt: IsNull() } });
  const inbox = (user: UserActor) =>
    bed.dataSource
      .getRepository(InAppNotificationEntity)
      .find({ where: { userId: user.userId, kind: "circle" }, order: { id: "ASC" } });
  let tokenSeq = 0;
  async function addToken(user: UserActor, locale: string | null = "en") {
    tokenSeq += 1;
    const token = `ExponentPushToken[own${tokenSeq}]`;
    await bed.dataSource
      .getRepository(PushTokenEntity)
      .save({ userId: user.userId, token, platform: "expo", locale });
    return token;
  }
  const pushesTo = (token: string) =>
    bed.pushSends.flatMap((send) => send.items).filter((item) => item.target === token);

  async function partner() {
    const owner = await bed.user();
    const a = await bed.user();
    const b = await bed.user();
    const circle = await circleWithMembers(bed, "partner", owner, [{ actor: a }, { actor: b }]);
    return { owner, a, b, id: circle.id };
  }

  const offer = (owner: CircleActor, circleId: string, target: UserActor) =>
    bed.circles.offerOwnership(owner, circleId, { memberId: memberIdIn(circleId, target) });

  describe("offer", () => {
    it("shows the pending offer to the owner and the target only", async () => {
      const { owner, a, b, id } = await partner();

      const detail = await offer(owner, id, a);

      expect(detail.pendingOwnershipTransfer).toMatchObject({
        toMemberId: memberIdIn(id, a),
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
      });
      const ttl =
        Date.parse(detail.pendingOwnershipTransfer?.expiresAt ?? "") -
        Date.parse(detail.pendingOwnershipTransfer?.createdAt ?? "");
      expect(ttl).toBe(7 * 86_400_000);
      expect((await bed.circles.detail(a, id)).pendingOwnershipTransfer).toBeDefined();
      expect((await bed.circles.detail(b, id)).pendingOwnershipTransfer).toBeUndefined();
    });

    it("lets only the owner offer, and only to another active adult member", async () => {
      const owner = await bed.user();
      const coParent = await bed.user();
      const adult = await bed.user();
      const family = await circleWithMembers(bed, "family", owner, [
        { actor: coParent, role: "parent" },
        { actor: adult },
      ]);
      const child = await bed.children.create(owner, family.id, {
        nickname: "Ali",
        birthYear: birthYearForAge(9),
        ...CONSENT,
      });

      expect(await rejection(offer(coParent, family.id, adult))).toEqual(
        coded(403, "Only the owner can transfer ownership", "NOT_CIRCLE_OWNER", "Forbidden"),
      );
      expect(
        await rejection(
          bed.circles.offerOwnership(owner, family.id, { memberId: memberIdIn(family.id, owner) }),
        ),
      ).toEqual(
        coded(
          400,
          "Ownership can only go to another adult member",
          "INVALID_TRANSFER_TARGET",
          "Bad Request",
        ),
      );
      // A child profile is never a valid target (its member id is the child id).
      expect(
        await rejection(bed.circles.offerOwnership(owner, family.id, { memberId: child.id })),
      ).toEqual(
        coded(
          400,
          "Ownership can only go to another adult member",
          "INVALID_TRANSFER_TARGET",
          "Bad Request",
        ),
      );
      expect(
        (
          await rejection(
            bed.circles.offerOwnership(owner, family.id, {
              memberId: "00000000-0000-4000-8000-000000000000",
            }),
          )
        ).status,
      ).toBe(404);
      const childSession: CircleActor = { kind: "child", childId: child.id, circleId: family.id };
      expect((await rejection(offer(childSession, family.id, adult))).status).toBe(403);
      expect(await transfers().count()).toBe(0);
    });

    it("replaces a pending offer with the new one (one pending per circle)", async () => {
      const { owner, a, b, id } = await partner();
      await offer(owner, id, a);

      const detail = await offer(owner, id, b);

      expect(detail.pendingOwnershipTransfer?.toMemberId).toBe(memberIdIn(id, b));
      const rows = await transfers().find({ order: { createdAt: "ASC" } });
      expect(rows.map((row) => row.status).sort()).toEqual(["cancelled", "pending"]);
      expect(rows.find((row) => row.status === "pending")?.toMemberId).toBe(b.userId);
    });

    it("rate-limits offers per owner", async () => {
      const { owner, a, b, id } = await partner();
      for (let i = 0; i < OWNERSHIP_TRANSFERS_PER_DAY; i += 1) {
        await offer(owner, id, i % 2 ? a : b);
      }
      expect((await rejection(offer(owner, id, a))).status).toBe(429);
    });
  });

  describe("accept", () => {
    it.each([
      ["partner", "member"],
      ["khatm_group", "admin"],
    ] as const)("hands a %s circle over; the old owner becomes %s", async (type, formerRole) => {
      const owner = await bed.user();
      const target = await bed.user();
      const circle = await circleWithMembers(bed, type, owner, [{ actor: target }]);
      await offer(owner, circle.id, target);

      const detail = await bed.circles.acceptOwnershipTransfer(target, circle.id);

      expect(detail.myRole).toBe("owner");
      expect(detail.pendingOwnershipTransfer).toBeUndefined();
      expect(await roleOf(circle.id, owner)).toBe(formerRole);
      expect(await roleOf(circle.id, target)).toBe("owner");
      expect(await ownerIdOf(circle.id)).toBe(target.userId);
      expect(await owners(circle.id)).toBe(1);
    });

    it("family: the old owner stays a parent and the acceptance is recorded as consent", async () => {
      const owner = await bed.user();
      const adult = await bed.user();
      const family = await circleWithMembers(bed, "family", owner, [{ actor: adult }]);
      await bed.children.create(owner, family.id, {
        nickname: "Ali",
        birthYear: birthYearForAge(9),
        ...CONSENT,
      });
      // Before: an adult member sees the child's nickname only (API-SEC-16).
      const before = await bed.circles.detail(adult, family.id);
      expect(before.members.find((m) => m.memberKind === "child")?.child).toEqual({
        nickname: "Ali",
        avatar: null,
      });
      await offer(owner, family.id, adult);

      const after = await bed.circles.acceptOwnershipTransfer(adult, family.id);

      expect(await roleOf(family.id, owner)).toBe("parent");
      expect(after.members.find((m) => m.memberKind === "child")?.child).toMatchObject({
        birthYear: birthYearForAge(9),
      });
      const [record] = await transfers().find();
      expect(record).toMatchObject({
        fromMemberId: owner.userId,
        toMemberId: adult.userId,
        status: "accepted",
        respondedAt: expect.any(Date),
        createdAt: expect.any(Date),
      });
    });

    it("refuses anyone but the target, including the owner", async () => {
      const { owner, a, b, id } = await partner();
      await offer(owner, id, a);
      const notTarget = coded(
        403,
        "Only the member offered ownership can answer",
        "NOT_TRANSFER_TARGET",
        "Forbidden",
      );

      expect(await rejection(bed.circles.acceptOwnershipTransfer(b, id))).toEqual(notTarget);
      expect(await rejection(bed.circles.acceptOwnershipTransfer(owner, id))).toEqual(notTarget);
      expect(await rejection(bed.circles.declineOwnershipTransfer(b, id))).toEqual(notTarget);
      expect(await ownerIdOf(id)).toBe(owner.userId);
    });

    it("refuses an expired offer (410) and stops showing it", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);
      await transfers().update({ status: "pending" }, { expiresAt: new Date(Date.now() - 1_000) });

      expect((await bed.circles.detail(owner, id)).pendingOwnershipTransfer).toBeUndefined();
      expect(await rejection(bed.circles.acceptOwnershipTransfer(a, id))).toEqual(
        coded(410, "Ownership transfer expired", "TRANSFER_EXPIRED", "Gone"),
      );
      expect((await transfers().findOneByOrFail({})).status).toBe("expired");
      expect(await ownerIdOf(id)).toBe(owner.userId);
      // Nothing pending any more.
      expect(await rejection(bed.circles.acceptOwnershipTransfer(a, id))).toEqual(
        coded(404, "No pending ownership transfer", "NO_PENDING_TRANSFER", "Not Found"),
      );
    });

    // In-memory SQLite runs one transaction at a time on one connection, so the
    // races are reproduced deterministically: the competing write commits at
    // the exact point a real concurrent request could slip in. On Postgres the
    // circle row lock serializes them; the conditional claim below is what
    // keeps the outcome single even without the lock.
    type TransactionFn = (manager: EntityManager) => Promise<unknown>;
    function beforeNextTransaction(competing: () => Promise<unknown>) {
      const original = bed.dataSource.transaction.bind(bed.dataSource) as (
        fn: TransactionFn,
      ) => Promise<unknown>;
      vi.spyOn(bed.dataSource, "transaction").mockImplementationOnce((async (fn: TransactionFn) => {
        await competing();
        return original(fn);
      }) as never);
    }

    it("accept loses cleanly to a cancel that committed first", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);
      beforeNextTransaction(() => bed.circles.cancelOwnershipTransfer(owner, id));

      expect(await rejection(bed.circles.acceptOwnershipTransfer(a, id))).toEqual(
        coded(404, "No pending ownership transfer", "NO_PENDING_TRANSFER", "Not Found"),
      );
      expect(await owners(id)).toBe(1);
      expect(await ownerIdOf(id)).toBe(owner.userId);
      expect((await transfers().findOneByOrFail({})).status).toBe("cancelled");
    });

    it("a cancel after the acceptance committed finds nothing to cancel", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);
      beforeNextTransaction(() => bed.circles.acceptOwnershipTransfer(a, id));

      // The caller was the owner when the request started; by the time its
      // transaction runs it no longer is, and nothing is pending.
      expect(await rejection(bed.circles.cancelOwnershipTransfer(owner, id))).toEqual(
        coded(404, "No pending ownership transfer", "NO_PENDING_TRANSFER", "Not Found"),
      );
      expect(await owners(id)).toBe(1);
      expect(await ownerIdOf(id)).toBe(a.userId);
      expect((await transfers().findOneByOrFail({})).status).toBe("accepted");
    });

    it("the conditional claim refuses an offer cancelled between read and claim (409)", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);
      const original = bed.dataSource.transaction.bind(bed.dataSource) as (
        fn: TransactionFn,
      ) => Promise<unknown>;
      vi.spyOn(bed.dataSource, "transaction").mockImplementationOnce((async (fn: TransactionFn) =>
        original((manager) => {
          let raced = false;
          const racing = new Proxy(manager, {
            get(target, prop) {
              if (prop === "update") {
                return async (...args: Parameters<EntityManager["update"]>) => {
                  if (!raced && args[0] === CircleOwnershipTransferEntity) {
                    raced = true;
                    // A cancel lands after the pending row was read.
                    await target.update(
                      CircleOwnershipTransferEntity,
                      { circleId: id, status: "pending" },
                      { status: "cancelled", respondedAt: new Date() },
                    );
                  }
                  return target.update(...args);
                };
              }
              const value = Reflect.get(target, prop, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          return fn(racing);
        })) as never);

      expect(await rejection(bed.circles.acceptOwnershipTransfer(a, id))).toEqual(
        coded(409, "Ownership transfer is no longer pending", "TRANSFER_NOT_PENDING", "Conflict"),
      );
      expect(await owners(id)).toBe(1);
      expect(await ownerIdOf(id)).toBe(owner.userId);
    });

    it("an owner leave after a committed acceptance keeps exactly one owner", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);
      beforeNextTransaction(() => bed.circles.acceptOwnershipTransfer(a, id));

      await bed.circles.leave(owner, id);

      expect(await owners(id)).toBe(1);
      expect(await ownerIdOf(id)).toBe(a.userId);
      expect(await roleOf(id, owner)).toBeNull();
    });

    it("a removal racing an acceptance can't remove the new owner", async () => {
      const owner = await bed.user();
      const admin = await bed.user();
      const target = await bed.user();
      const khatm = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: admin, role: "admin" },
        { actor: target },
      ]);
      await offer(owner, khatm.id, target);
      beforeNextTransaction(() => bed.circles.acceptOwnershipTransfer(target, khatm.id));

      expect(
        (await rejection(bed.circles.removeMember(admin, khatm.id, memberIdIn(khatm.id, target))))
          .status,
      ).toBe(403);
      expect(await owners(khatm.id)).toBe(1);
      expect(await roleOf(khatm.id, target)).toBe("owner");
    });

    it("the previous owner can't re-role the new owner in a racing request", async () => {
      const owner = await bed.user();
      const target = await bed.user();
      const khatm = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: target, role: "admin" },
      ]);
      await offer(owner, khatm.id, target);
      beforeNextTransaction(() => bed.circles.acceptOwnershipTransfer(target, khatm.id));

      expect(
        (
          await rejection(
            bed.circles.updateMemberRole(owner, khatm.id, memberIdIn(khatm.id, target), {
              role: "member",
            }),
          )
        ).status,
      ).toBe(403);
      expect(await owners(khatm.id)).toBe(1);
      expect(await roleOf(khatm.id, target)).toBe("owner");
      expect(await roleOf(khatm.id, owner)).toBe("admin");
    });
  });

  describe("decline, cancel, leave and removal", () => {
    it("declines: the owner stays owner and the offer is closed", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);

      await bed.circles.declineOwnershipTransfer(a, id);

      expect((await transfers().findOneByOrFail({})).status).toBe("declined");
      expect(await ownerIdOf(id)).toBe(owner.userId);
    });

    it("cancels (owner only); a cancelled offer can't be accepted", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);

      expect((await rejection(bed.circles.cancelOwnershipTransfer(a, id))).status).toBe(403);
      await bed.circles.cancelOwnershipTransfer(owner, id);

      expect(await rejection(bed.circles.acceptOwnershipTransfer(a, id))).toEqual(
        coded(404, "No pending ownership transfer", "NO_PENDING_TRANSFER", "Not Found"),
      );
      expect(await rejection(bed.circles.cancelOwnershipTransfer(owner, id))).toEqual(
        coded(404, "No pending ownership transfer", "NO_PENDING_TRANSFER", "Not Found"),
      );
    });

    it("blocks the owner from leaving while an offer is pending", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);

      expect(await rejection(bed.circles.leave(owner, id))).toEqual(
        coded(
          409,
          "Cancel the pending ownership transfer before leaving",
          "OWNERSHIP_TRANSFER_PENDING",
          "Conflict",
        ),
      );
      expect(await roleOf(id, owner)).toBe("owner");

      await bed.circles.cancelOwnershipTransfer(owner, id);
      await bed.circles.leave(owner, id);
      expect(await owners(id)).toBe(1);
      expect(await roleOf(id, owner)).toBeNull();
    });

    it("voids the offer when the target is removed or leaves", async () => {
      const removed = await partner();
      await offer(removed.owner, removed.id, removed.a);
      await bed.circles.removeMember(removed.owner, removed.id, memberIdIn(removed.id, removed.a));
      expect((await transfers().findOneByOrFail({ circleId: removed.id })).status).toBe("voided");
      // The removed target is no longer a member at all.
      expect(
        (await rejection(bed.circles.acceptOwnershipTransfer(removed.a, removed.id))).body,
      ).toMatchObject({ code: "NOT_A_MEMBER" });

      const left = await partner();
      await offer(left.owner, left.id, left.a);
      await bed.circles.leave(left.a, left.id);
      expect((await transfers().findOneByOrFail({ circleId: left.id })).status).toBe("voided");
      expect(await ownerIdOf(left.id)).toBe(left.owner.userId);
    });

    it("drops offers made or received by a deleted account", async () => {
      const { owner, a, id } = await partner();
      await offer(owner, id, a);

      await bed.dataSource.transaction((manager) => purgeUserCircleData(manager, a.userId));

      expect(await transfers().count()).toBe(0);
      expect(await ownerIdOf(id)).toBe(owner.userId);
    });
  });

  describe("membership notifications", () => {
    it("notifies the target of an offer, then both owners (only) of the change", async () => {
      const { owner, a, b, id } = await partner();
      const ownerToken = await addToken(owner);
      const aToken = await addToken(a);
      const bToken = await addToken(b);

      await offer(owner, id, a);
      const [offerRow] = await inbox(a);
      expect(offerRow?.routeData).toMatchObject({
        type: "circle",
        event: "circle_ownership_offer",
        circleId: id,
        href: `/partner?circleId=${id}`,
      });
      expect(pushesTo(aToken)).toHaveLength(1);
      // Push payload: ids and the route only — no circle or member names.
      const [push] = pushesTo(aToken);
      expect(push?.notification.data).toEqual({
        type: "circle",
        event: "circle_ownership_offer",
        circleId: id,
        route: `/partner?circleId=${id}`,
        url: `/partner?circleId=${id}`,
      });
      expect(JSON.stringify(push)).not.toContain("partner circle");

      await bed.circles.acceptOwnershipTransfer(a, id);
      expect((await inbox(owner)).map((row) => row.routeData?.event)).toEqual([
        "circle_ownership_changed",
      ]);
      expect((await inbox(a)).map((row) => row.routeData?.event)).toEqual([
        "circle_ownership_offer",
        "circle_ownership_changed",
      ]);
      expect(await inbox(b)).toEqual([]);
      expect(pushesTo(ownerToken)).toHaveLength(1);
      expect(pushesTo(bToken)).toHaveLength(0);
    });

    it("tells a removed member (once) and never pushes them later circle events", async () => {
      const owner = await bed.user();
      const member = await bed.user();
      const stayer = await bed.user();
      const khatm = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: member },
        { actor: stayer },
      ]);
      const memberToken = await addToken(member);
      const stayerToken = await addToken(stayer);

      await bed.circles.removeMember(owner, khatm.id, memberIdIn(khatm.id, member));
      const [removedRow] = await inbox(member);
      expect(removedRow?.routeData).toMatchObject({
        event: "circle_removed",
        circleId: khatm.id,
        circleName: "khatm_group circle",
        href: "/circles",
      });
      expect(pushesTo(memberToken)).toHaveLength(1);

      await bed.events.emit({
        type: "khatm_completed",
        circleId: khatm.id,
        khatmId: KHATM_ID,
        round: 1,
      });
      expect(await inbox(member)).toHaveLength(1);
      expect(pushesTo(memberToken)).toHaveLength(1);
      expect(pushesTo(stayerToken)).toHaveLength(1);
    });

    it("tells a member their role changed (and not when it didn't)", async () => {
      const owner = await bed.user();
      const member = await bed.user();
      const khatm = await circleWithMembers(bed, "khatm_group", owner, [{ actor: member }]);

      await bed.circles.updateMemberRole(owner, khatm.id, memberIdIn(khatm.id, member), {
        role: "admin",
      });
      await bed.circles.updateMemberRole(owner, khatm.id, memberIdIn(khatm.id, member), {
        role: "admin",
      });

      const rows = await inbox(member);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.routeData).toMatchObject({
        event: "circle_role_changed",
        role: "admin",
        href: `/khatm-groups?circleId=${khatm.id}`,
      });
    });

    it("honours the master switch for pushes (the inbox row is written either way)", async () => {
      const { owner, a, id } = await partner();
      const aToken = await addToken(a);
      await bed.dataSource.getRepository(SyncRecordEntity).save({
        userId: a.userId,
        entity: "preferences",
        recordId: "preferences",
        data: { notificationPrefs: { masterEnabled: false } },
        updatedAt: new Date(),
      });

      await offer(owner, id, a);

      expect(await inbox(a)).toHaveLength(1);
      expect(pushesTo(aToken)).toHaveLength(0);
    });
  });

  describe("localized membership pushes", () => {
    /**
     * Runs all four events against members whose push tokens are registered in
     * `locale` and returns each event's push (the recipient-facing copy).
     */
    async function pushesIn(locale: string | null) {
      const owner = await bed.user();
      const target = await bed.user();
      const removed = await bed.user();
      const khatm = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: target },
        { actor: removed },
      ]);
      const targetToken = await addToken(target, locale);
      const removedToken = await addToken(removed, locale);
      await bed.circles.updateMemberRole(owner, khatm.id, memberIdIn(khatm.id, target), {
        role: "admin",
      });
      await offer(owner, khatm.id, target);
      await bed.circles.acceptOwnershipTransfer(target, khatm.id);
      await bed.circles.removeMember(target, khatm.id, memberIdIn(khatm.id, removed));
      const byEvent = new Map<string, { title: string; body: string; data: unknown }>();
      for (const item of [...pushesTo(targetToken), ...pushesTo(removedToken)]) {
        byEvent.set(item.notification.data.event as string, {
          title: item.notification.title,
          body: item.notification.body,
          data: item.notification.data,
        });
      }
      return { byEvent, circleName: "khatm_group circle" };
    }

    const EVENTS: CircleMembershipEventType[] = [
      "circle_role_changed",
      "circle_ownership_offer",
      "circle_ownership_changed",
      "circle_removed",
    ];

    it.each(["ar", "ur", "fr", "tr"] as const)(
      "sends every event in the recipient's app language (%s)",
      async (locale) => {
        const { byEvent, circleName } = await pushesIn(locale);

        for (const type of EVENTS) {
          const push = byEvent.get(type);
          expect(push, type).toBeDefined();
          expect({ title: push?.title, body: push?.body }).toEqual(
            CIRCLE_MEMBERSHIP_PUSH_COPY[locale][type],
          );
          // Content-free in every language: no names in the text or the data.
          expect(JSON.stringify(push)).not.toContain(circleName);
          expect(Object.keys(push?.data as object).sort()).toEqual(
            ["circleId", "event", "route", "type", "url"].sort(),
          );
        }
      },
    );

    it.each([
      ["an unknown locale", "xx"],
      ["no locale on the token", null],
    ])("falls back to English for %s", async (_label, locale) => {
      const { byEvent } = await pushesIn(locale);

      for (const type of EVENTS) {
        const push = byEvent.get(type);
        expect({ title: push?.title, body: push?.body }).toEqual(
          CIRCLE_MEMBERSHIP_PUSH_COPY.en[type],
        );
      }
    });

    it("uses the synced app language when the token has no locale", async () => {
      const { owner, a, id } = await partner();
      const aToken = await addToken(a, null);
      await bed.dataSource.getRepository(SyncRecordEntity).save({
        userId: a.userId,
        entity: "preferences",
        recordId: "preferences",
        data: { locale: "ur" },
        updatedAt: new Date(),
      });

      await offer(owner, id, a);

      const [push] = pushesTo(aToken);
      expect({ title: push?.notification.title, body: push?.notification.body }).toEqual(
        CIRCLE_MEMBERSHIP_PUSH_COPY.ur.circle_ownership_offer,
      );
    });
  });

  describe("NOT_A_MEMBER", () => {
    it("gives a former member the 404 plus a stable code, and a stranger a plain 404", async () => {
      const { owner, a, id } = await partner();
      const stranger = await bed.user();
      await bed.circles.removeMember(owner, id, memberIdIn(id, a));

      expect(await rejection(bed.circles.detail(a, id))).toEqual(
        coded(404, "Circle not found", "NOT_A_MEMBER", "Not Found"),
      );
      const plain = await rejection(bed.circles.detail(stranger, id));
      expect(plain.status).toBe(404);
      expect(JSON.stringify(plain.body)).not.toContain("NOT_A_MEMBER");
    });

    it("returns the coded body over HTTP for a member who left", async () => {
      const app: INestApplication = bed.module.createNestApplication();
      app.setGlobalPrefix("api/v1");
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
      );
      app.useGlobalFilters(new SafeExceptionFilter());
      await app.init();
      try {
        const session = await bed.module
          .get(AuthService)
          .completeOAuth(AuthProvider.Google, { code: "leaver" });
        const leaver: UserActor = { kind: "user", userId: session.userId, accountType: "user" };
        const owner = await bed.user();
        const circle = await circleWithMembers(bed, "partner", owner, [{ actor: leaver }]);
        await bed.circles.leave(leaver, circle.id);

        const response = await request(app.getHttpServer())
          .get(`/api/v1/circles/${circle.id}`)
          .set("Authorization", `Bearer ${session.accessToken}`)
          .expect(404);

        expect(response.body).toEqual({
          statusCode: 404,
          message: "Circle not found",
          error: "Not Found",
          code: "NOT_A_MEMBER",
        });
      } finally {
        await app.close();
      }
    });
  });
});
