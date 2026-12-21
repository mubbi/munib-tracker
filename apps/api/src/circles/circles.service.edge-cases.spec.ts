import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { NotFoundException } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CircleEntity, CircleMemberEntity } from "../database/entities";
import {
  BED_TIMEOUT_MS,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
} from "../test-support/circles";

/**
 * Edges of CirclesService reached only through data states the API itself
 * rarely produces: soft-deleted circles that still have member rows, circles
 * without a name (rows written before names were required) and circles whose
 * members have all left.
 */
describe("CirclesService edge cases", () => {
  let bed: CirclesTestBed;

  beforeEach(async () => {
    bed = await createCirclesTestBed();
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    await bed.close();
  });

  const circles = () => bed.dataSource.getRepository(CircleEntity);
  const members = () => bed.dataSource.getRepository(CircleMemberEntity);

  it("lists nothing when the caller's only circle was deleted but the membership lingers", async () => {
    const owner = await bed.user();
    const circle = await bed.circles.create(owner, { type: "partner", name: "Us" });
    await circles().update({ id: circle.id }, { deletedAt: new Date() });

    await expect(bed.circles.list(owner)).resolves.toEqual({ items: [] });
    // The membership row itself is untouched (retention cleans it up later).
    expect(await members().count({ where: { circleId: circle.id } })).toBe(1);
  });

  it("lists only live circles next to a deleted one, with their own member counts", async () => {
    const owner = await bed.user();
    const friend = await bed.user();
    const kept = await circleWithMembers(bed, "partner", owner, [{ actor: friend }]);
    const gone = await bed.circles.create(owner, { type: "khatm_group", name: "Old" });
    await circles().update({ id: gone.id }, { deletedAt: new Date() });

    const { items } = await bed.circles.list(owner);

    expect(items).toEqual([
      expect.objectContaining({ id: kept.id, myRole: "owner", memberCount: 2 }),
    ]);
  });

  it("shows an unnamed circle with an empty name in the list and the invite preview", async () => {
    const owner = await bed.user();
    const joiner = await bed.user();
    const circle = await bed.circles.create(owner, { type: "khatm_group", name: "Temp" });
    await circles().update({ id: circle.id }, { name: null });
    const invite = await bed.circles.createInvite(owner, circle.id, { role: "member" });

    const { items } = await bed.circles.list(owner);
    expect(items).toEqual([expect.objectContaining({ id: circle.id, name: "" })]);

    await expect(bed.circles.previewInvite(joiner, invite.code)).resolves.toMatchObject({
      circleType: "khatm_group",
      circleName: "",
      memberCount: 1,
      alreadyMember: false,
    });
  });

  it("previews a circle whose members have all left with a member count of zero", async () => {
    const owner = await bed.user();
    const joiner = await bed.user();
    const circle = await bed.circles.create(owner, { type: "khatm_group", name: "Empty" });
    const invite = await bed.circles.createInvite(owner, circle.id, { role: "member" });
    await members().update({ circleId: circle.id }, { leftAt: new Date() });

    await expect(bed.circles.previewInvite(joiner, invite.code)).resolves.toMatchObject({
      circleName: "Empty",
      memberCount: 0,
      alreadyMember: false,
    });
    expect(await bed.circles.memberCount(circle.id)).toBe(0);
  });

  it("refuses a new circle at the per-user limit and writes nothing (count is in the write tx)", async () => {
    const owner = await bed.user();
    for (let i = 0; i < CIRCLE_LIMITS.maxActiveCirclesPerUser; i += 1) {
      await bed.circles.create(owner, { type: "khatm_group", name: `G${i}` });
    }
    const before = await circles().count();
    await expect(
      bed.circles.create(owner, { type: "khatm_group", name: "One too many" }),
    ).rejects.toThrow("Too many circles");
    expect(await circles().count()).toBe(before);

    // Leaving one frees a slot.
    const [first] = (await bed.circles.list(owner)).items;
    await bed.circles.leave(owner, first?.id as string);
    await expect(
      bed.circles.create(owner, { type: "khatm_group", name: "Now fits" }),
    ).resolves.toMatchObject({ name: "Now fits", myRole: "owner" });
  });

  it("counts zero members for a circle id that does not exist", async () => {
    await expect(bed.circles.memberCount("00000000-0000-4000-8000-000000000000")).resolves.toBe(0);
  });

  it("refuses to preview an invite of a deleted circle as not found", async () => {
    const owner = await bed.user();
    const joiner = await bed.user();
    const circle = await bed.circles.create(owner, { type: "khatm_group", name: "Gone" });
    const invite = await bed.circles.createInvite(owner, circle.id, { role: "member" });
    await circles().update({ id: circle.id }, { deletedAt: new Date() });

    await expect(bed.circles.previewInvite(joiner, invite.code)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(bed.circles.join(joiner, { code: invite.code })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
