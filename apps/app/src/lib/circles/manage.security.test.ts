import { CIRCLE_ROLES, type CircleRole, type CircleType } from "@munib-tracker/shared/circles";

import { makeCircleMember } from "@/test-support/circles";

import {
  ASSIGNABLE_ROLES,
  childNicknames,
  manageCapabilities,
  memberManagement,
  needsTypedConfirmation,
  parentPromotionConsequence,
} from "./manage";

/**
 * The full "Manage circle" permission matrix, checked against the server rules
 * restated here independently (`apps/api/src/circles` — `MANAGER_ROLES`,
 * `updateMemberRole`, `removeMember`): the screen must never offer an action
 * the server would refuse, nor hide one it allows. Every circle type × viewer
 * role × target role × (me / not me) × (adult / child) is enumerated.
 */

const TYPES: CircleType[] = ["family", "partner", "khatm_group"];
const MANAGERS: Record<CircleType, CircleRole[]> = {
  family: ["owner", "parent"],
  partner: ["owner", "member"],
  khatm_group: ["owner", "admin"],
};
const ROLES_BY_TYPE: Record<CircleType, CircleRole[]> = {
  family: ["parent", "member"],
  partner: ["member"],
  khatm_group: ["admin", "member"],
};

/** Server: may `viewer` remove an adult non-owner `target` (not themselves)? */
function serverAllowsRemove(type: CircleType, viewer: CircleRole, target: CircleRole): boolean {
  if (!MANAGERS[type].includes(viewer)) return false;
  if (viewer === "owner") return true;
  if (type === "partner") return false;
  if (type === "family" && target === "parent") return false;
  if (type === "khatm_group" && target === "admin") return false;
  return true;
}

type Case = [CircleType, CircleRole, CircleRole, boolean, "user" | "child"];
const CASES: Case[] = TYPES.flatMap((type) =>
  CIRCLE_ROLES.flatMap((viewer) =>
    CIRCLE_ROLES.flatMap((target) =>
      [false, true].flatMap((isMe) =>
        (["user", "child"] as const).map((kind): Case => [type, viewer, target, isMe, kind]),
      ),
    ),
  ),
);

describe("memberManagement — exhaustive matrix", () => {
  it.each(CASES)("%s: %s viewing %s (me=%p, %s)", (type, viewer, target, isMe, kind) => {
    const result = memberManagement(type, viewer, { role: target, isMe, memberKind: kind });
    const manager = MANAGERS[type].includes(viewer);
    const actionable = manager && target !== "owner" && !isMe && kind === "user";

    expect(result.canRemove).toBe(actionable && serverAllowsRemove(type, viewer, target));

    const expectedRoles =
      actionable && viewer === "owner" && ROLES_BY_TYPE[type].length > 1
        ? ROLES_BY_TYPE[type].filter((role) => role !== target)
        : [];
    expect(result.roleTargets).toEqual(expectedRoles);
    // Never offers a role the server's per-type allow-list refuses.
    for (const role of result.roleTargets) expect(ROLES_BY_TYPE[type]).toContain(role);

    // A blocked row always says why, except for viewers who manage nothing.
    if (manager && !result.canRemove && result.roleTargets.length === 0 && viewer !== "owner") {
      expect(result.note).not.toBeNull();
    }
    if (!manager) expect(result.note).toBeNull();
  });
});

describe("manageCapabilities — every role", () => {
  it.each(TYPES.flatMap((type) => CIRCLE_ROLES.map((role) => [type, role] as const)))(
    "%s / %s",
    (type, role) => {
      const caps = manageCapabilities(type, role);
      const manager = MANAGERS[type].includes(role);

      expect(caps.canManage).toBe(manager);
      expect(caps.canRename).toBe(manager);
      expect(caps.canManageInvites).toBe(manager);
      expect(caps.canChangeRoles).toBe(manager && role === "owner" && type !== "partner");
      expect(caps.canRemoveMembers).toBe(manager && (type !== "partner" || role === "owner"));
      expect(caps.canDeleteKhatms).toBe(manager && type === "khatm_group");
    },
  );

  it("never lets a child profile manage anything", () => {
    for (const type of TYPES) {
      expect(Object.values(manageCapabilities(type, "child")).some(Boolean)).toBe(false);
    }
  });

  it("assigns only roles that exist and never owner or child", () => {
    for (const type of TYPES) {
      expect(ASSIGNABLE_ROLES[type]).toEqual(ROLES_BY_TYPE[type]);
      expect(ASSIGNABLE_ROLES[type]).not.toContain("owner");
      expect(ASSIGNABLE_ROLES[type]).not.toContain("child");
    }
  });
});

describe("access-granting promotions", () => {
  it.each(
    TYPES.flatMap((type) =>
      (["admin", "parent", "member"] as const).map((to) => [type, to] as const),
    ),
  )("%s → %s needs a typed confirmation only for family parent", (type, to) => {
    expect(needsTypedConfirmation(type, to)).toBe(type === "family" && to === "parent");
  });

  it("names every child, skipping a child row with neither a nickname nor a display name", () => {
    const members = [
      makeCircleMember({ memberId: "m1", memberKind: "user", role: "owner", displayName: "Mum" }),
      makeCircleMember({
        memberId: "c1",
        memberKind: "child",
        role: "child",
        displayName: "Shown name",
        child: { nickname: "  Amina ", avatar: null },
      }),
      makeCircleMember({
        memberId: "c2",
        memberKind: "child",
        role: "child",
        displayName: "Yusuf",
        child: null,
      }),
      makeCircleMember({
        memberId: "c3",
        memberKind: "child",
        role: "child",
        displayName: null,
        child: null,
      }),
    ];

    expect(childNicknames(members)).toEqual(["Amina", "Yusuf"]);
    expect(parentPromotionConsequence(members, ", ").params).toEqual({ children: "Amina, Yusuf" });
  });

  it("never names an adult member as a child", () => {
    const members = [
      makeCircleMember({ memberId: "m2", memberKind: "user", role: "member", displayName: "Dad" }),
    ];
    expect(parentPromotionConsequence(members, ", ")).toEqual({
      key: "circles.manage.members.confirm.role.family.parentNoChildren",
      params: {},
    });
  });
});
