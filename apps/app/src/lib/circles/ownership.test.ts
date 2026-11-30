import { ApiError } from "@munib-tracker/api-client";

import i18n from "@/i18n";
import { makeCircleDetail, makeCircleMember } from "@/test-support/circles";

import type { CircleDetail, CircleMember } from "./api";
import {
  OWNERSHIP_ERROR_KEYS,
  OWNERSHIP_TRANSFER_DAYS,
  offerConsequence,
  offerTimeLeft,
  ownershipErrorKey,
  ownershipFailureMessage,
  ownershipState,
  PREVIOUS_OWNER_ROLE,
  pendingTransferRefusal,
  transferCandidates,
  transferConsequence,
} from "./ownership";

const t = i18n.t.bind(i18n);
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-30T12:00:00.000Z");

const OWNER = makeCircleMember({ memberId: "m-own", role: "owner", displayName: "Amina" });
const ME_OWNER = makeCircleMember({ ...OWNER, isMe: true });
const BILAL = makeCircleMember({ memberId: "m-b", role: "member", displayName: "Bilal" });
const SARA = makeCircleMember({ memberId: "m-s", role: "parent", displayName: "Sara" });
const kid = (nickname: string, id: string): CircleMember =>
  makeCircleMember({
    memberId: id,
    memberKind: "child",
    role: "child",
    displayName: null,
    child: { nickname, avatar: null },
  });

function detail(overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({
    type: "family",
    myRole: "owner",
    myMemberId: "m-own",
    members: [ME_OWNER, SARA, BILAL, kid("Ali", "c1")],
    ...overrides,
  });
}

const pending = (toMemberId: string, expiresInMs: number) => ({
  toMemberId,
  createdAt: new Date(NOW - DAY).toISOString(),
  expiresAt: new Date(NOW + expiresInMs).toISOString(),
});

describe("who can be offered ownership", () => {
  it("lists active adults other than the owner (never a child profile)", () => {
    expect(transferCandidates(detail()).map((m) => m.memberId)).toEqual(["m-s", "m-b"]);
  });

  it("offers nothing to a non-owner", () => {
    expect(transferCandidates(detail({ myRole: "parent" }))).toEqual([]);
  });

  it("hands the previous owner the highest non-owner role per circle type", () => {
    expect(PREVIOUS_OWNER_ROLE).toEqual({
      family: "parent",
      khatm_group: "admin",
      partner: "member",
    });
    expect(OWNERSHIP_TRANSFER_DAYS).toBe(7);
  });
});

describe("ownershipState", () => {
  it("is none without a pending offer", () => {
    expect(ownershipState(detail(), NOW)).toEqual({ kind: "none" });
  });

  it("shows the owner their pending offer and its target", () => {
    const state = ownershipState(
      detail({ pendingOwnershipTransfer: pending("m-b", 3 * DAY) }),
      NOW,
    );
    expect(state).toMatchObject({ kind: "offered", expired: false });
    expect(state.kind === "offered" ? state.target?.memberId : null).toBe("m-b");
  });

  it("tells the target who offered it, and notices expiry", () => {
    const meBilal = makeCircleMember({ ...BILAL, isMe: true });
    const asTarget = detail({
      myRole: "member",
      myMemberId: "m-b",
      members: [OWNER, SARA, meBilal],
      pendingOwnershipTransfer: pending("m-b", -1),
    });
    const state = ownershipState(asTarget, NOW);
    expect(state).toMatchObject({ kind: "offeredToMe", expired: true });
    expect(state.kind === "offeredToMe" ? state.from?.memberId : null).toBe("m-own");
  });

  it("shows nothing to anyone else (the server wouldn't send it, but be safe)", () => {
    const other = detail({
      myRole: "parent",
      myMemberId: "m-s",
      pendingOwnershipTransfer: pending("m-b", DAY),
    });
    expect(ownershipState(other, NOW)).toEqual({ kind: "none" });
  });
});

describe("offerTimeLeft", () => {
  it.each([
    [3 * DAY, { kind: "days", count: 3 }],
    [2.5 * DAY, { kind: "days", count: 3 }],
    [DAY, { kind: "soon" }],
    [60_000, { kind: "soon" }],
    [0, null],
    [-DAY, null],
  ])("%p ms left → %p", (left, expected) => {
    expect(offerTimeLeft(new Date(NOW + left).toISOString(), NOW)).toEqual(expected);
  });

  it("treats an unreadable date as expired", () => {
    expect(offerTimeLeft("not a date", NOW)).toBeNull();
  });
});

describe("consequence copy", () => {
  it("names every child when offering a family", () => {
    const members = [ME_OWNER, BILAL, kid("Ali", "c1"), kid("Maryam", "c2")];
    const copy = transferConsequence("family", members, "Bilal", ", ");
    expect(copy).toEqual({
      key: "circles.ownership.consequence.family",
      params: { name: "Bilal", children: "Ali, Maryam" },
    });
    expect(t(copy.key, copy.params)).toContain("Ali, Maryam");
  });

  it("says when a family has no children yet", () => {
    expect(transferConsequence("family", [ME_OWNER, BILAL], "Bilal", ", ").key).toBe(
      "circles.ownership.consequence.familyNoChildren",
    );
    expect(offerConsequence("family", [OWNER, BILAL], "Amina", ", ").key).toBe(
      "circles.ownership.offerBody.familyNoChildren",
    );
  });

  it.each(["khatm_group", "partner"] as const)("has %s copy for both sides", (type) => {
    const owner = transferConsequence(type, [], "Bilal", ", ");
    const target = offerConsequence(type, [], "Amina", ", ");
    expect(i18n.exists(owner.key)).toBe(true);
    expect(i18n.exists(target.key)).toBe(true);
  });

  it("tells the target exactly which children's data they'd hold", () => {
    const copy = offerConsequence("family", [OWNER, kid("Ali", "c1")], "Amina", ", ");
    expect(t(copy.key, copy.params)).toContain("Ali");
  });
});

describe("transfer error codes", () => {
  const coded = (status: number, code: string) =>
    new ApiError(code, status, { statusCode: status, message: "x", code });

  it.each(Object.entries(OWNERSHIP_ERROR_KEYS))("%s has localized copy", (code, key) => {
    expect(ownershipErrorKey(coded(409, code))).toBe(key);
    expect(i18n.exists(key)).toBe(true);
  });

  it("reads a 429 as the daily offer limit only for ownership actions", () => {
    const limited = new ApiError("Too many ownership transfers", 429);
    expect(ownershipErrorKey(limited, { rateLimit: true })).toBe("circles.ownership.error.tooMany");
    expect(ownershipErrorKey(limited)).toBeUndefined();
  });

  it("never surfaces the server's English", () => {
    const uncoded = new ApiError("Member not found", 404);
    expect(ownershipFailureMessage(t, uncoded)).toBe(t("circles.manage.error.notFound"));
  });

  it("explains a Leave refused by a pending offer, and only that", () => {
    expect(pendingTransferRefusal(t, coded(409, "OWNERSHIP_TRANSFER_PENDING"))).toBe(
      t("circles.ownership.pendingBlocksLeave"),
    );
    expect(pendingTransferRefusal(t, new ApiError("x", 409))).toBeUndefined();
  });
});
