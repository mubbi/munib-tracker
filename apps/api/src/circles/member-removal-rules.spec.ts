import type { CircleRole } from "@munib-tracker/shared/circles";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { IsNull } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CircleMemberEntity } from "../database/entities";
import {
  BED_TIMEOUT_MS,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  memberIdIn,
  type UserActor,
} from "../test-support/circles";
import { CircleAccessService } from "./circle-access.service";
import { assertMayRemoveMember } from "./circles.service";

/**
 * Owner decisions (2026-11-30):
 * - Partner circles: only the owner removes another member.
 * - Group khatm: only the owner removes or re-roles an admin; admins still
 *   remove ordinary members.
 * Same 403 shape as the existing family "Only the owner can remove a parent".
 * Leaving yourself is never affected.
 */
describe("who may remove / re-role whom", () => {
  let bed: CirclesTestBed;

  beforeEach(async () => {
    bed = await createCirclesTestBed();
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    await bed.close();
  });

  const isActive = async (circleId: string, user: UserActor) =>
    (await bed.dataSource
      .getRepository(CircleMemberEntity)
      .count({ where: { circleId, memberId: user.userId, leftAt: IsNull() } })) === 1;

  async function expectForbidden(promise: Promise<unknown>, message: string) {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error).toMatchObject({ status: 403, message });
    expect((error as ForbiddenException).getResponse()).toEqual({
      statusCode: 403,
      message,
      error: "Forbidden",
    });
  }

  describe("partner circle", () => {
    async function partner() {
      const owner = await bed.user();
      const a = await bed.user();
      const b = await bed.user();
      const circle = await circleWithMembers(bed, "partner", owner, [{ actor: a }, { actor: b }]);
      return { owner, a, b, id: circle.id };
    }

    it("lets the owner remove a partner", async () => {
      const { owner, a, id } = await partner();
      await bed.circles.removeMember(owner, id, memberIdIn(id, a));
      expect(await isActive(id, a)).toBe(false);
    });

    it("refuses a non-owner partner removing another partner", async () => {
      const { a, b, id } = await partner();
      await expectForbidden(
        bed.circles.removeMember(a, id, memberIdIn(id, b)),
        "Only the owner can remove a member",
      );
      expect(await isActive(id, b)).toBe(true);
    });

    it("still refuses removing the owner, and sends self-removal to leave", async () => {
      const { owner, a, id } = await partner();
      await expectForbidden(
        bed.circles.removeMember(a, id, memberIdIn(id, owner)),
        "The owner can't be removed",
      );
      await expect(bed.circles.removeMember(a, id, memberIdIn(id, a))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("keeps leaving and renaming open to every partner", async () => {
      const { a, b, id } = await partner();
      await expect(bed.circles.update(a, id, { name: "Duo 2" })).resolves.toMatchObject({
        name: "Duo 2",
      });
      await bed.circles.leave(b, id);
      expect(await isActive(id, b)).toBe(false);
    });
  });

  describe("group khatm", () => {
    async function khatm() {
      const owner = await bed.user();
      const admin = await bed.user();
      const admin2 = await bed.user();
      const member = await bed.user();
      const circle = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: admin, role: "admin" },
        { actor: admin2, role: "admin" },
        { actor: member },
      ]);
      return { owner, admin, admin2, member, id: circle.id };
    }

    it("lets the owner remove an admin and a member", async () => {
      const { owner, admin, member, id } = await khatm();
      await bed.circles.removeMember(owner, id, memberIdIn(id, admin));
      await bed.circles.removeMember(owner, id, memberIdIn(id, member));
      expect(await isActive(id, admin)).toBe(false);
      expect(await isActive(id, member)).toBe(false);
    });

    it("lets an admin remove an ordinary member", async () => {
      const { admin, member, id } = await khatm();
      await bed.circles.removeMember(admin, id, memberIdIn(id, member));
      expect(await isActive(id, member)).toBe(false);
    });

    it("refuses an admin removing another admin", async () => {
      const { admin, admin2, id } = await khatm();
      await expectForbidden(
        bed.circles.removeMember(admin, id, memberIdIn(id, admin2)),
        "Only the owner can remove an admin",
      );
      expect(await isActive(id, admin2)).toBe(true);
    });

    it("refuses an ordinary member removing anyone (managers only, as before)", async () => {
      const { admin, member, id } = await khatm();
      await expectForbidden(
        bed.circles.removeMember(member, id, memberIdIn(id, admin)),
        "Only circle managers can do this",
      );
    });

    it("lets only the owner change an admin's role", async () => {
      const { owner, admin, admin2, member, id } = await khatm();
      await expectForbidden(
        bed.circles.updateMemberRole(admin, id, memberIdIn(id, admin2), { role: "member" }),
        "Only the owner can change roles",
      );
      await expectForbidden(
        bed.circles.updateMemberRole(admin, id, memberIdIn(id, member), { role: "admin" }),
        "Only the owner can change roles",
      );
      const detail = await bed.circles.updateMemberRole(owner, id, memberIdIn(id, admin2), {
        role: "member",
      });
      expect(detail.members.find((m) => m.memberId === memberIdIn(id, admin2))?.role).toBe(
        "member",
      );
    });

    it("lets an admin leave on their own", async () => {
      const { admin, id } = await khatm();
      await bed.circles.leave(admin, id);
      expect(await isActive(id, admin)).toBe(false);
    });
  });

  /**
   * The rules are decided again on fresh rows under the circle lock: a role
   * change that commits between the snapshot checks and the removal wins.
   * SQLite can't race, so the change is applied right after the snapshot read.
   */
  describe("re-checks the rules under the lock", () => {
    async function khatmGroup() {
      const owner = await bed.user();
      const admin = await bed.user();
      const member = await bed.user();
      const circle = await circleWithMembers(bed, "khatm_group", owner, [
        { actor: admin, role: "admin" },
        { actor: member },
      ]);
      return { owner, admin, member, id: circle.id };
    }

    const setRole = (circleId: string, user: UserActor, role: "admin" | "member") =>
      bed.dataSource
        .getRepository(CircleMemberEntity)
        .update({ circleId, memberId: user.userId }, { role });

    it("refuses an admin demoted after the manager check", async () => {
      const { admin, member, id } = await khatmGroup();
      const access = bed.module.get(CircleAccessService);
      const requireManager = access.requireManager.bind(access);
      vi.spyOn(access, "requireManager").mockImplementationOnce(async (actor, circleId) => {
        const context = await requireManager(actor, circleId);
        await setRole(id, admin, "member");
        return context;
      });
      await expectForbidden(
        bed.circles.removeMember(admin, id, memberIdIn(id, member)),
        "Only circle managers can do this",
      );
      expect(await isActive(id, member)).toBe(true);
    });

    it("refuses removing a member promoted to admin after the target was read", async () => {
      const { admin, member, id } = await khatmGroup();
      const access = bed.module.get(CircleAccessService);
      const findTarget = access.findActiveMemberByPublicId.bind(access);
      vi.spyOn(access, "findActiveMemberByPublicId").mockImplementationOnce(
        async (circleId, publicId) => {
          const target = await findTarget(circleId, publicId);
          await setRole(id, member, "admin");
          return target;
        },
      );
      await expectForbidden(
        bed.circles.removeMember(admin, id, memberIdIn(id, member)),
        "Only the owner can remove an admin",
      );
      expect(await isActive(id, member)).toBe(true);
    });

    it("assertMayRemoveMember applies the documented order of rules", () => {
      const owner = { memberId: "o", role: "owner" as const };
      const parent = { memberId: "p", role: "parent" as const };
      const user = (memberId: string, role: CircleRole) => ({
        memberId,
        memberKind: "user" as const,
        role,
      });
      expect(() => assertMayRemoveMember("family", parent, user("o", "owner"))).toThrow(
        "The owner can't be removed",
      );
      expect(() =>
        assertMayRemoveMember("family", parent, { ...user("c", "child"), memberKind: "child" }),
      ).toThrow(BadRequestException);
      expect(() => assertMayRemoveMember("family", parent, user("p", "parent"))).toThrow(
        "Use leave to remove yourself",
      );
      expect(() => assertMayRemoveMember("family", parent, user("x", "parent"))).toThrow(
        "Only the owner can remove a parent",
      );
      expect(() => assertMayRemoveMember("family", parent, user("x", "member"))).not.toThrow();
      expect(() =>
        assertMayRemoveMember("partner", { memberId: "a", role: "member" }, user("x", "member")),
      ).toThrow("Only the owner can remove a member");
      expect(() =>
        assertMayRemoveMember("khatm_group", { memberId: "a", role: "admin" }, user("x", "admin")),
      ).toThrow("Only the owner can remove an admin");
      expect(() => assertMayRemoveMember("khatm_group", owner, user("x", "admin"))).not.toThrow();
    });
  });

  describe("family (unchanged)", () => {
    it("still lets only the owner remove a parent; a parent may remove an adult member", async () => {
      const owner = await bed.user();
      const coParent = await bed.user();
      const otherParent = await bed.user();
      const adult = await bed.user();
      const circle = await circleWithMembers(bed, "family", owner, [
        { actor: coParent, role: "parent" },
        { actor: otherParent, role: "parent" },
        { actor: adult, role: "member" },
      ]);
      await expectForbidden(
        bed.circles.removeMember(coParent, circle.id, memberIdIn(circle.id, otherParent)),
        "Only the owner can remove a parent",
      );
      await bed.circles.removeMember(coParent, circle.id, memberIdIn(circle.id, adult));
      expect(await isActive(circle.id, adult)).toBe(false);
    });
  });
});
