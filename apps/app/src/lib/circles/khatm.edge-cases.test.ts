import { ApiError } from "@munib-tracker/api-client";

import { makeCircleMember, makeKhatmDetail, makeKhatmPart } from "@/test-support/circles";

import {
  applyOptimisticPartAction,
  classifyKhatmError,
  khatmErrorKey,
  khatmProgress,
  memberById,
  needsDeadlineDecision,
  partStartAyah,
  roundRobinMemberIds,
} from "./khatm";

const NOW = new Date("2026-11-24T10:00:00.000Z");

describe("applyOptimisticPartAction transitions", () => {
  it("gives a part back (release) and reopens it", () => {
    const detail = makeKhatmDetail({
      partCount: 2,
      parts: [makeKhatmPart(1, { assigneeMemberId: "me", status: "assigned" }), makeKhatmPart(2)],
    });
    const next = applyOptimisticPartAction(detail, 1, "release", "me", NOW);
    expect(next.parts[0]).toMatchObject({ assigneeMemberId: null, status: "open", dealt: false });
    expect(next.parts[0]?.updatedAt).toBe(NOW.toISOString());
    expect(next.parts[1]).toBe(detail.parts[1]);
  });

  it("marks a claimed part as being read", () => {
    const detail = makeKhatmDetail({
      partCount: 2,
      parts: [makeKhatmPart(1, { assigneeMemberId: "me", status: "assigned", dealt: true })],
    });
    const next = applyOptimisticPartAction(detail, 1, "reading", "me", NOW);
    expect(next.parts[0]).toMatchObject({
      assigneeMemberId: "me",
      status: "reading",
      dealt: false,
    });
  });

  it("lowers the done count when a finished part is reopened by a manager", () => {
    const detail = makeKhatmDetail({
      partCount: 2,
      parts: [
        makeKhatmPart(1, { assigneeMemberId: "m-2", status: "done" }),
        makeKhatmPart(2, { assigneeMemberId: "m-2", status: "done" }),
      ],
      status: "active",
    });
    expect(detail.doneCount).toBe(2);
    const next = applyOptimisticPartAction(detail, 1, { assign: null }, "me", NOW);
    expect(next.doneCount).toBe(1);
    expect(next.status).toBe("active");
    expect(next.parts[0]).toMatchObject({ status: "open", assigneeMemberId: null });
  });
});

describe("roundRobinMemberIds", () => {
  it("breaks join-time ties by member id", () => {
    const joinedAt = "2026-11-01T10:00:00.000Z";
    const members = [
      makeCircleMember({ memberId: "m-b", joinedAt }),
      makeCircleMember({ memberId: "m-a", joinedAt }),
      makeCircleMember({ memberId: "m-0", joinedAt: "2026-10-01T10:00:00.000Z" }),
    ];
    expect(roundRobinMemberIds(members)).toEqual(["m-0", "m-a", "m-b"]);
  });
});

describe("classifyKhatmError / khatmErrorKey", () => {
  it.each([
    [404, "notFound"],
    [403, "forbidden"],
    [429, "rateLimited"],
    [500, "unknown"],
  ] as const)("HTTP %i → %s", (status, kind) => {
    expect(classifyKhatmError(new ApiError("x", status))).toBe(kind);
    expect(khatmErrorKey(kind)).toBe(`khatmGroups.error.${kind}`);
  });
});

describe("khatmProgress totals", () => {
  it("falls back to the number of parts when partCount is zero", () => {
    const progress = khatmProgress({
      partCount: 0,
      parts: [makeKhatmPart(1, { status: "done" }), makeKhatmPart(2)],
    });
    expect(progress).toMatchObject({ done: 1, open: 1, total: 2, fraction: 0.5 });
  });

  it("reports zero progress for an empty grid", () => {
    expect(khatmProgress({ partCount: 0, parts: [] })).toEqual({
      done: 0,
      reading: 0,
      claimed: 0,
      open: 0,
      total: 0,
      fraction: 0,
    });
  });
});

describe("needsDeadlineDecision", () => {
  it("trusts the server's deadlinePassed flag without a deadline date", () => {
    const khatm = makeKhatmDetail({ deadline: null, deadlinePassed: true });
    expect(needsDeadlineDecision(khatm, NOW)).toBe(true);
  });

  it("is false when no deadline is set and none has passed", () => {
    const khatm = makeKhatmDetail({ deadline: null, deadlinePassed: false });
    expect(needsDeadlineDecision(khatm, NOW)).toBe(false);
  });
});

describe("memberById", () => {
  const members = [makeCircleMember({ memberId: "m-1" }), makeCircleMember({ memberId: "m-2" })];

  it("finds a member by id", () => {
    expect(memberById(members, "m-2")?.memberId).toBe("m-2");
  });

  it("returns undefined for an unassigned part, unknown id or missing list", () => {
    expect(memberById(members, null)).toBeUndefined();
    expect(memberById(members, "m-x")).toBeUndefined();
    expect(memberById(undefined, "m-1")).toBeUndefined();
  });
});

describe("partStartAyah", () => {
  it("returns null when the juz start table has no entry for a valid juz", () => {
    expect(partStartAyah("juz", 3, [[1, 1]])).toBeNull();
  });
});
