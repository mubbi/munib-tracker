import { makeCircleMember } from "@/test-support/circles";

import {
  buildPartnerRows,
  nudgeOutcomeKey,
  nudgeSlotKey,
  sanitizePartnerGoal,
  sanitizePartnerGoalMap,
} from "./partner";

describe("sanitizePartnerGoal rejects malformed values", () => {
  it.each([
    ["a string", "fard5"],
    ["a number", 3],
    ["non-numeric pages", { kind: "quranPages", pages: "lots" }],
    ["a non-string custom label", { kind: "custom", label: 42 }],
  ])("%s → null", (_label, raw) => {
    expect(sanitizePartnerGoal(raw)).toBeNull();
  });

  it("returns an empty map for a non-object store value", () => {
    expect(sanitizePartnerGoalMap("goals")).toEqual({});
    expect(sanitizePartnerGoalMap(7)).toEqual({});
  });
});

describe("buildPartnerRows ordering", () => {
  it("puts me first, then partners by join time", () => {
    const members = [
      makeCircleMember({ memberId: "late", joinedAt: "2026-11-05T10:00:00.000Z" }),
      makeCircleMember({ memberId: "early", joinedAt: "2026-11-02T10:00:00.000Z" }),
      makeCircleMember({ memberId: "me", isMe: true, joinedAt: "2026-11-09T10:00:00.000Z" }),
      makeCircleMember({ memberId: "mid", joinedAt: "2026-11-03T10:00:00.000Z" }),
    ];
    const rows = buildPartnerRows(members, [], "2026-11-24", 1);
    expect(rows.map((r) => r.memberId)).toEqual(["me", "early", "mid", "late"]);
  });
});

describe("nudge keys", () => {
  it("keys a nudge slot by recipient and kind", () => {
    expect(nudgeSlotKey("m-2", "dua")).toBe("m-2|dua");
    expect(nudgeSlotKey("m-2", "reminder")).toBe("m-2|reminder");
  });

  it.each([
    ["dua", "sent", "partnerCircle.nudge.duaSent"],
    ["reminder", "sent", "partnerCircle.nudge.reminderSent"],
    ["dua", "alreadySent", "partnerCircle.nudge.alreadyDua"],
    ["reminder", "alreadySent", "partnerCircle.nudge.alreadyReminder"],
    ["dua", "offline", "partnerCircle.nudge.offline"],
    ["reminder", "error", "partnerCircle.nudge.error"],
  ] as const)("%s + %s → %s", (kind, outcome, key) => {
    expect(nudgeOutcomeKey(kind, outcome)).toBe(key);
  });
});
