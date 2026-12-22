import { randomUUID } from "node:crypto";
import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { IsNull } from "typeorm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CircleEntity, CircleJoinRequestEntity, CircleMemberEntity } from "../database/entities";
import {
  BED_TIMEOUT_MS,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  type UserActor,
} from "../test-support/circles";
import { purgeExpiredCircleData, purgeUserCircleData } from "./circle-lifecycle";

const DAY_MS = 86_400_000;

describe("public group khatms (D90)", () => {
  let bed: CirclesTestBed;

  beforeEach(async () => {
    bed = await createCirclesTestBed();
  }, BED_TIMEOUT_MS);
  afterEach(() => bed.close());

  /** A khatm group with an active khatm, public in the given join mode. */
  async function publicKhatm(
    owner: UserActor,
    joinMode: "instant" | "approval" = "instant",
    name = "Masjid Noor",
    title = "Ramadan khatm",
  ) {
    const circle = await bed.circles.create(owner, {
      type: "khatm_group",
      name,
      visibility: "public",
      joinMode,
    });
    await bed.khatms.create(owner, circle.id, { title, intention: "For the ummah" });
    return circle;
  }

  const isMember = async (circleId: string, actor: UserActor) =>
    (await bed.dataSource
      .getRepository(CircleMemberEntity)
      .count({ where: { circleId, memberId: actor.userId, leftAt: IsNull() } })) > 0;

  describe("settings", () => {
    it("defaults every circle to private + instant and reports both", async () => {
      const owner = await bed.user();
      const circle = await bed.circles.create(owner, { type: "khatm_group", name: "G" });
      expect(circle).toMatchObject({ visibility: "private", joinMode: "instant" });
    });

    it("refuses public settings on family and partner circles", async () => {
      const owner = await bed.user();
      await expect(
        bed.circles.create(owner, { type: "partner", name: "P", visibility: "public" }),
      ).rejects.toMatchObject({ status: 400 });
      const partner = await bed.circles.create(owner, { type: "partner", name: "P" });
      await expect(
        bed.circles.update(owner, partner.id, { joinMode: "approval" }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("lets only the owner change visibility; admins may change the join mode", async () => {
      const owner = await bed.user();
      const admin = await bed.user();
      const circle = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: admin, role: "admin" },
      ]);
      await expect(
        bed.circles.update(admin, circle.id, { visibility: "public" }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        bed.circles.update(admin, circle.id, { joinMode: "approval" }),
      ).resolves.toMatchObject({ joinMode: "approval" });
      await expect(
        bed.circles.update(owner, circle.id, { visibility: "public" }),
      ).resolves.toMatchObject({ visibility: "public" });
    });

    it("needs a linked account to list a group publicly", async () => {
      const guest = await bed.user("guest");
      await expect(
        bed.circles.create(guest, { type: "khatm_group", name: "G", visibility: "public" }),
      ).rejects.toMatchObject({ status: 401 });
      const circle = await bed.circles.create(guest, { type: "khatm_group", name: "G" });
      await expect(
        bed.circles.update(guest, circle.id, { visibility: "public" }),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("going private cancels open requests and hides the group", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await bed.publicKhatms.join(asker, circle.id, {});
      await bed.circles.update(owner, circle.id, { visibility: "private" });
      expect((await bed.publicKhatms.listRequests(owner, circle.id)).items).toEqual([]);
      expect((await bed.publicKhatms.browse(asker, {})).items).toEqual([]);
      await expect(bed.publicKhatms.join(asker, circle.id, {})).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe("browse", () => {
    it("lists public groups with an active khatm, with progress and my state", async () => {
      const owner = await bed.user();
      const me = await bed.user();
      const pub = await publicKhatm(owner, "approval");
      await bed.circles.create(owner, { type: "khatm_group", name: "Private one" });
      await bed.circles.create(owner, {
        type: "khatm_group",
        name: "Public, no khatm yet",
        visibility: "public",
      });
      await bed.publicKhatms.join(me, pub.id, {});

      const { items, nextPage } = await bed.publicKhatms.browse(me, {});
      expect(nextPage).toBeNull();
      expect(items).toEqual([
        expect.objectContaining({
          circleId: pub.id,
          circleName: "Masjid Noor",
          title: "Ramadan khatm",
          intention: "For the ummah",
          memberCount: 1,
          full: false,
          joinMode: "approval",
          myState: "requested",
          partCount: 30,
          doneCount: 0,
          round: 1,
        }),
      ]);
      // Member names and ids never leave the group.
      expect(JSON.stringify(items)).not.toContain(owner.userId);
    });

    it("lists a khatm without an intention as `null`", async () => {
      const owner = await bed.user();
      const me = await bed.user();
      const circle = await bed.circles.create(owner, {
        type: "khatm_group",
        name: "Quiet readers",
        visibility: "public",
      });
      await bed.khatms.create(owner, circle.id, { title: "Weekly khatm" });
      const { items } = await bed.publicKhatms.browse(me, { q: "quiet" });
      expect(items).toEqual([expect.objectContaining({ circleId: circle.id, intention: null })]);
    });

    it("searches group names and titles case-insensitively, `%` matching literally", async () => {
      const owner = await bed.user();
      const me = await bed.user();
      await publicKhatm(owner, "instant", "Masjid Noor", "Ramadan khatm");
      await publicKhatm(owner, "instant", "Family 100% club", "Weekly khatm");
      const names = async (q: string) =>
        (await bed.publicKhatms.browse(me, { q })).items.map((i) => i.circleName);
      expect(await names("noor")).toEqual(["Masjid Noor"]);
      expect(await names("WEEKLY")).toEqual(["Family 100% club"]);
      expect(await names("100%")).toEqual(["Family 100% club"]);
      expect(await names("%")).toEqual(["Family 100% club"]);
    });

    it("pages newest first", async () => {
      const owner = await bed.user();
      const me = await bed.user();
      const size = CIRCLE_LIMITS.publicKhatmPageSize;
      for (let i = 0; i <= size; i += 1) await publicKhatm(owner, "instant", `G${i}`);
      const first = await bed.publicKhatms.browse(me, {});
      expect(first.items).toHaveLength(size);
      expect(first.nextPage).toBe(1);
      const second = await bed.publicKhatms.browse(me, { page: 1 });
      expect(second.items).toHaveLength(1);
      expect(second.nextPage).toBeNull();
    });

    it("is for linked accounts only", async () => {
      const guest = await bed.user("guest");
      await expect(bed.publicKhatms.browse(guest, {})).rejects.toMatchObject({ status: 401 });
    });
  });

  describe("instant join", () => {
    it("adds the member straight away, idempotently", async () => {
      const owner = await bed.user();
      const joiner = await bed.user();
      const circle = await publicKhatm(owner);
      await expect(
        bed.publicKhatms.join(joiner, circle.id, { displayName: "Bilal" }),
      ).resolves.toEqual({ result: "joined" });
      await expect(bed.publicKhatms.join(joiner, circle.id, {})).resolves.toEqual({
        result: "joined",
      });
      const detail = await bed.circles.detail(joiner, circle.id);
      expect(detail.members.find((m) => m.isMe)?.displayName).toBe("Bilal");
    });

    it("refuses guests and groups that aren't public", async () => {
      const owner = await bed.user();
      const guest = await bed.user("guest");
      const circle = await publicKhatm(owner);
      await expect(bed.publicKhatms.join(guest, circle.id, {})).rejects.toMatchObject({
        status: 401,
      });
      const hidden = await bed.circles.create(owner, { type: "khatm_group", name: "Hidden" });
      await expect(bed.publicKhatms.join(await bed.user(), hidden.id, {})).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe("approval join", () => {
    it("leaves one request; a manager accepts it and the requester becomes a member", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await expect(
        bed.publicKhatms.join(asker, circle.id, { displayName: "Amina" }),
      ).resolves.toEqual({ result: "requested" });
      await bed.publicKhatms.join(asker, circle.id, {});
      expect(await isMember(circle.id, asker)).toBe(false);

      const detail = await bed.circles.detail(owner, circle.id);
      expect(detail.pendingJoinRequests).toBe(1);
      const { items } = await bed.publicKhatms.listRequests(owner, circle.id);
      expect(items).toEqual([expect.objectContaining({ displayName: "Amina" })]);

      const after = await bed.publicKhatms.decide(owner, circle.id, items[0]?.id ?? "", true);
      expect(after.items).toEqual([]);
      expect(await isMember(circle.id, asker)).toBe(true);
      // An answered request can't be answered again.
      await expect(
        bed.publicKhatms.decide(owner, circle.id, items[0]?.id ?? "", false),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("declines without adding, and the requester can withdraw", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      const other = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await bed.publicKhatms.join(asker, circle.id, {});
      await bed.publicKhatms.join(other, circle.id, {});
      const { items } = await bed.publicKhatms.listRequests(owner, circle.id);
      await bed.publicKhatms.decide(owner, circle.id, items[0]?.id ?? "", false);
      await bed.publicKhatms.cancelRequest(other, circle.id);
      expect(await isMember(circle.id, asker)).toBe(false);
      expect((await bed.publicKhatms.listRequests(owner, circle.id)).items).toEqual([]);
      // Members only: hide counts from non-managers.
      await bed.publicKhatms.join(asker, circle.id, {});
      const accepted = (await bed.publicKhatms.listRequests(owner, circle.id)).items[0];
      await bed.publicKhatms.decide(owner, circle.id, accepted?.id ?? "", true);
      expect((await bed.circles.detail(asker, circle.id)).pendingJoinRequests).toBeUndefined();
    });

    it("only managers see and answer requests", async () => {
      const owner = await bed.user();
      const member = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      const invite = await bed.circles.createInvite(owner, circle.id, {});
      await bed.circles.join(member, { code: invite.code });
      await expect(bed.publicKhatms.listRequests(member, circle.id)).rejects.toMatchObject({
        status: 403,
      });
    });

    it("caps open requests per account", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      for (let i = 0; i < CIRCLE_LIMITS.maxPendingJoinRequestsPerUser; i += 1) {
        const circle = await publicKhatm(owner, "approval", `G${i}`);
        await bed.publicKhatms.join(asker, circle.id, {});
      }
      const one = await publicKhatm(owner, "approval", "One more");
      await expect(bed.publicKhatms.join(asker, one.id, {})).rejects.toMatchObject({
        status: 409,
      });
    });
  });

  describe("approval edge cases", () => {
    it("caps open requests per group", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await bed.dataSource.getRepository(CircleJoinRequestEntity).insert(
        Array.from({ length: CIRCLE_LIMITS.maxPendingJoinRequestsPerCircle }, () => ({
          id: randomUUID(),
          circleId: circle.id,
          requesterId: randomUUID(),
          displayName: null,
          status: "pending" as const,
        })),
      );
      await expect(bed.publicKhatms.join(asker, circle.id, {})).rejects.toMatchObject({
        status: 409,
      });
    });

    it("settles a request whose asker joined by invite meanwhile, without a second membership", async () => {
      const owner = await bed.user();
      const asker = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await bed.publicKhatms.join(asker, circle.id, {});
      const invite = await bed.circles.createInvite(owner, circle.id, {});
      await bed.circles.join(asker, { code: invite.code });

      const [open] = (await bed.publicKhatms.listRequests(owner, circle.id)).items;
      const after = await bed.publicKhatms.decide(owner, circle.id, open?.id ?? "", true);
      expect(after.items).toEqual([]);
      const memberships = await bed.dataSource
        .getRepository(CircleMemberEntity)
        .count({ where: { circleId: circle.id, memberId: asker.userId } });
      expect(memberships).toBe(1);
    });

    it("answers 404 for an unknown request id", async () => {
      const owner = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await expect(
        bed.publicKhatms.decide(owner, circle.id, randomUUID(), true),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("cleanup", () => {
    it("deletes a deleted account's requests and old answered ones", async () => {
      const owner = await bed.user();
      const gone = await bed.user();
      const answered = await bed.user();
      const circle = await publicKhatm(owner, "approval");
      await bed.publicKhatms.join(gone, circle.id, {});
      await bed.publicKhatms.join(answered, circle.id, {});
      await bed.dataSource.transaction((m) => purgeUserCircleData(m, gone.userId));
      const requests = bed.dataSource.getRepository(CircleJoinRequestEntity);
      expect(await requests.count({ where: { requesterId: gone.userId } })).toBe(0);

      const [left] = (await bed.publicKhatms.listRequests(owner, circle.id)).items;
      await bed.publicKhatms.decide(owner, circle.id, left?.id ?? "", false);
      const later = new Date(Date.now() + (CIRCLE_LIMITS.joinRequestRetentionDays + 1) * DAY_MS);
      await bed.dataSource.transaction((m) => purgeExpiredCircleData(m, later));
      expect(await requests.count()).toBe(0);
    });

    it("a dissolved group stops being public", async () => {
      const owner = await bed.user();
      const circle = await publicKhatm(owner);
      await bed.circles.remove(owner, circle.id);
      const row = await bed.dataSource.getRepository(CircleEntity).findOneByOrFail({
        id: circle.id,
      });
      expect(row.visibility).toBe("private");
    });
  });
});
