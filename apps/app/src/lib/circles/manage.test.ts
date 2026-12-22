import { ApiError } from "@munib-tracker/api-client";
import { CIRCLE_LIMITS, type CircleRole, type CircleType } from "@munib-tracker/shared/circles";

import i18n from "@/i18n";
import { makeCircleMember } from "@/test-support/circles";

import {
  ASSIGNABLE_ROLES,
  circleNameChanged,
  circleNameIssue,
  classifyManageError,
  manageCapabilities,
  manageErrorKey,
  manageErrorNeedsRefresh,
  manageFailureMessage,
  memberManagement,
  needsTypedConfirmation,
  normalizeCircleName,
  parentPromotionConsequence,
  removeConsequenceKey,
  roleChangeConsequenceKey,
  typedConfirmationWord,
} from "./manage";

const t = i18n.t.bind(i18n);

type Caps = ReturnType<typeof manageCapabilities>;
const caps = (over: Partial<Caps>): Caps => ({
  canManage: true,
  canRename: true,
  canChangeRoles: false,
  canRemoveMembers: true,
  canManageInvites: true,
  canDeleteKhatms: false,
  canTransferOwnership: false,
  canSetVisibility: false,
  canSetJoinMode: false,
  canReviewJoinRequests: false,
  ...over,
});
const NONE = caps({
  canManage: false,
  canRename: false,
  canRemoveMembers: false,
  canManageInvites: false,
});

describe("manageCapabilities mirrors the server's role rules", () => {
  // [type, my role, expected] — MANAGER_ROLES: family owner/parent, partner owner/member,
  // khatm owner/admin; role changes are owner-only and need 2+ roles for the type.
  it.each<[CircleType, CircleRole, Caps]>([
    // Ownership transfer is the owner's alone, in every circle type.
    ["family", "owner", caps({ canChangeRoles: true, canTransferOwnership: true })],
    ["family", "parent", caps({})],
    ["family", "member", NONE],
    ["family", "child", NONE],
    ["partner", "owner", caps({ canTransferOwnership: true })],
    // Owner decision 2026-11-30: only the partner circle's owner removes anyone.
    ["partner", "member", caps({ canRemoveMembers: false })],
    [
      "khatm_group",
      "owner",
      caps({
        canChangeRoles: true,
        canDeleteKhatms: true,
        canTransferOwnership: true,
        // D90: only the owner lists the group publicly; any manager sets the join mode.
        canSetVisibility: true,
        canSetJoinMode: true,
        canReviewJoinRequests: true,
      }),
    ],
    [
      "khatm_group",
      "admin",
      caps({ canDeleteKhatms: true, canSetJoinMode: true, canReviewJoinRequests: true }),
    ],
    ["khatm_group", "member", NONE],
  ])("%s · %s", (type, role, expected) => {
    expect(manageCapabilities(type, role)).toEqual(expected);
  });
});

describe("memberManagement (per-member actions)", () => {
  const adult = (role: CircleRole) => makeCircleMember({ role, memberKind: "user", isMe: false });
  const child = makeCircleMember({ role: "child", memberKind: "child", isMe: false });

  it.each<[CircleType, CircleRole, CircleRole, string[], boolean, string | null]>([
    // type, my role, target role, role targets, can remove, note
    ["family", "owner", "parent", ["member"], true, null],
    ["family", "owner", "member", ["parent"], true, null],
    ["family", "parent", "parent", [], false, "ownerOnlyParent"],
    ["family", "parent", "member", [], true, null],
    ["family", "member", "member", [], false, null],
    ["partner", "owner", "member", [], true, null],
    ["partner", "member", "member", [], false, "ownerOnlyPartner"],
    ["khatm_group", "owner", "admin", ["member"], true, null],
    ["khatm_group", "owner", "member", ["admin"], true, null],
    ["khatm_group", "admin", "member", [], true, null],
    // Only the owner removes or re-roles an admin.
    ["khatm_group", "admin", "admin", [], false, "ownerOnlyAdmin"],
    ["khatm_group", "member", "member", [], false, null],
  ])("%s · I'm %s · target %s", (type, myRole, targetRole, roles, canRemove, note) => {
    expect(memberManagement(type, myRole, adult(targetRole))).toEqual({
      roleTargets: roles,
      canRemove,
      note,
    });
  });

  it.each<CircleType>(["family", "partner", "khatm_group"])(
    "never offers anything on the owner (%s)",
    (type) => {
      expect(memberManagement(type, "owner", adult("owner"))).toEqual({
        roleTargets: [],
        canRemove: false,
        note: "owner",
      });
    },
  );

  it("never offers removing or re-roling yourself (use Leave)", () => {
    const me = makeCircleMember({ role: "parent", isMe: true });
    expect(memberManagement("family", "parent", me)).toEqual({
      roleTargets: [],
      canRemove: false,
      note: "self",
    });
  });

  it("shows the owner note on the owner's own row (a family owner deletes, not leaves)", () => {
    const meOwner = makeCircleMember({ role: "owner", isMe: true });
    expect(memberManagement("family", "owner", meOwner).note).toBe("owner");
  });

  it("sends child profiles to their own profile (the server rejects removing them)", () => {
    expect(memberManagement("family", "owner", child)).toEqual({
      roleTargets: [],
      canRemove: false,
      note: "child",
    });
  });

  it("only offers roles the server accepts for the circle type", () => {
    for (const type of ["family", "partner", "khatm_group"] as const) {
      for (const role of ["admin", "parent", "member"] as const) {
        for (const next of memberManagement(type, "owner", adult(role)).roleTargets) {
          expect(ASSIGNABLE_ROLES[type]).toContain(next);
          expect(next).not.toBe(role);
        }
      }
    }
  });
});

describe("consequence copy", () => {
  it("picks the family-parent removal text for parents only", () => {
    expect(removeConsequenceKey("family", "parent")).toBe(
      "circles.manage.members.confirm.remove.familyParent",
    );
    expect(removeConsequenceKey("family", "member")).toBe(
      "circles.manage.members.confirm.remove.family",
    );
    expect(removeConsequenceKey("khatm_group", "admin")).toBe(
      "circles.manage.members.confirm.remove.khatm_group",
    );
  });

  it("has English copy for every reachable role change and removal", () => {
    const keys = [
      roleChangeConsequenceKey("family", "parent"),
      roleChangeConsequenceKey("family", "member"),
      roleChangeConsequenceKey("khatm_group", "admin"),
      roleChangeConsequenceKey("khatm_group", "member"),
      removeConsequenceKey("family", "member"),
      removeConsequenceKey("family", "parent"),
      removeConsequenceKey("partner", "member"),
      removeConsequenceKey("khatm_group", "member"),
    ];
    for (const key of keys) expect(i18n.exists(key)).toBe(true);
  });
});

describe("promoting to family parent", () => {
  const kid = (nickname: string, memberId: string) =>
    makeCircleMember({
      memberId,
      memberKind: "child",
      role: "child",
      displayName: null,
      // A nickname-only summary (what non-parents get) is enough.
      child: { nickname, avatar: null },
    });
  const adult = makeCircleMember({ memberId: "m-a", role: "member", displayName: "Bilal" });

  it("needs a typed confirmation only for family → parent", () => {
    expect(needsTypedConfirmation("family", "parent")).toBe(true);
    expect(needsTypedConfirmation("family", "member")).toBe(false);
    expect(needsTypedConfirmation("khatm_group", "admin")).toBe(false);
  });

  it("says so when the family has no children yet", () => {
    const result = parentPromotionConsequence([adult], ", ");
    expect(result).toEqual({
      key: "circles.manage.members.confirm.role.family.parentNoChildren",
      params: {},
    });
    expect(i18n.exists(result.key)).toBe(true);
  });

  it("names one child", () => {
    expect(parentPromotionConsequence([adult, kid("Ali", "c1")], ", ").params).toEqual({
      children: "Ali",
    });
  });

  it("names every child, in circle order, with the locale separator", () => {
    const kids = Array.from({ length: CIRCLE_LIMITS.familyMaxChildren }, (_, i) =>
      kid(`Kid ${i + 1}`, `c${i}`),
    );
    const { key, params } = parentPromotionConsequence([adult, ...kids], "، ");
    expect(key).toBe("circles.manage.members.confirm.role.family.parent");
    expect(params.children?.split("، ")).toHaveLength(CIRCLE_LIMITS.familyMaxChildren);
    expect(t(key, params)).toContain("Kid 1، Kid 2");
  });

  it("types the member's display name, or the fixed word when they have none", () => {
    expect(typedConfirmationWord({ displayName: "  Bilal " }, "parent")).toEqual({
      word: "Bilal",
      isName: true,
    });
    expect(typedConfirmationWord({ displayName: null }, "parent")).toEqual({
      word: "parent",
      isName: false,
    });
    expect(typedConfirmationWord({ displayName: "   " }, "parent").isName).toBe(false);
  });
});

describe("circle name rules (UpdateCircleDto)", () => {
  it("trims and turns control characters into spaces like the server", () => {
    expect(normalizeCircleName("  Al\nNoor\t ")).toBe("Al Noor");
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["Family", null],
    ["x".repeat(CIRCLE_LIMITS.nameMaxLength), null],
    ["x".repeat(CIRCLE_LIMITS.nameMaxLength + 1), "tooLong"],
  ])("%p → %p", (raw, issue) => {
    expect(circleNameIssue(raw)).toBe(issue);
  });

  it("counts an emoji as one character, as the server does", () => {
    expect(circleNameIssue("🌙".repeat(CIRCLE_LIMITS.nameMaxLength))).toBeNull();
  });

  it("treats whitespace-only edits as unchanged", () => {
    expect(circleNameChanged(" Family ", "Family")).toBe(false);
    expect(circleNameChanged("Family 2", "Family")).toBe(true);
  });
});

describe("classifyManageError", () => {
  it.each<[unknown, string]>([
    [new ApiError("down", 0), "offline"],
    [new Error("Network request failed"), "offline"],
    [new ApiError("down", 503), "server"],
    [new ApiError("slow down", 429), "server"],
    [new ApiError("no", 403), "forbidden"],
    [new ApiError("gone", 404), "notFound"],
    [new ApiError("bad", 400), "rejected"],
    [new Error("boom"), "unknown"],
  ])("%p → %s", (error, kind) => {
    expect(classifyManageError(error)).toBe(kind);
  });

  it("re-reads the circle only when someone else changed it", () => {
    expect(manageErrorNeedsRefresh("forbidden")).toBe(true);
    expect(manageErrorNeedsRefresh("notFound")).toBe(true);
    expect(manageErrorNeedsRefresh("rejected")).toBe(true);
    expect(manageErrorNeedsRefresh("offline")).toBe(false);
    expect(manageErrorNeedsRefresh("unknown")).toBe(false);
  });

  it("has a message for every 4xx kind and uses the shared copy offline", () => {
    for (const kind of ["forbidden", "notFound", "rejected", "unknown"] as const) {
      expect(i18n.exists(manageErrorKey(kind))).toBe(true);
    }
    expect(manageFailureMessage(t, new ApiError("no", 403))).toBe(
      t("circles.manage.error.forbidden"),
    );
    expect(manageFailureMessage(t, new ApiError("down", 0))).toBe(t("uiFeedback.needsInternet"));
  });
});
