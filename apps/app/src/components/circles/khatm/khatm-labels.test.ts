import i18n from "@/i18n";
import { makeCircleMember, makeKhatmPart } from "@/test-support/circles";

import {
  assigneeName,
  khatmPartTitle,
  khatmStatusLabel,
  partAccessibilityLabel,
} from "./khatm-labels";

const t = i18n.t.bind(i18n);

const members = [
  makeCircleMember({ memberId: "m-me", isMe: true, displayName: "Me" }),
  makeCircleMember({ memberId: "m-2", displayName: "Bilal" }),
  makeCircleMember({ memberId: "m-3", displayName: null }),
];

describe("khatmPartTitle", () => {
  it.each([
    ["juz", 3, "Juz 3"],
    ["hizb", 12, "Hizb 12"],
    ["surah", 18, "Al-Kahf (18)"],
    ["surah", 115, "Surah 115"],
  ] as const)("%s %d → %s", (unit, no, expected) => {
    expect(khatmPartTitle(unit, no, t)).toBe(expected);
  });
});

describe("khatmStatusLabel", () => {
  it("translates the part status", () => {
    expect(khatmStatusLabel("assigned", t)).toBe("Claimed");
    expect(khatmStatusLabel("done", t)).toBe("Done");
  });
});

describe("assigneeName", () => {
  it("is null for an unclaimed part", () => {
    expect(assigneeName(members, { assigneeMemberId: null }, t)).toBeNull();
  });

  it("names me, another member, an unnamed member and someone who left", () => {
    expect(assigneeName(members, { assigneeMemberId: "m-me" }, t)).toBe("You");
    expect(assigneeName(members, { assigneeMemberId: "m-2" }, t)).toBe("Bilal");
    expect(assigneeName(members, { assigneeMemberId: "m-3" }, t)).toBe("Member");
    expect(assigneeName(members, { assigneeMemberId: "m-gone" }, t)).toBe("Former member");
    expect(assigneeName(undefined, { assigneeMemberId: "m-2" }, t)).toBe("Former member");
  });
});

describe("partAccessibilityLabel", () => {
  it("is title + status for an open part", () => {
    expect(partAccessibilityLabel("juz", makeKhatmPart(4), members, t)).toBe("Juz 4, Open");
  });

  it("adds the assignee and the stale note", () => {
    const part = makeKhatmPart(5, { assigneeMemberId: "m-2", status: "reading", stale: true });
    expect(partAccessibilityLabel("juz", part, members, t)).toBe(
      "Juz 5, Reading, Bilal, idle for a while",
    );
  });
});
