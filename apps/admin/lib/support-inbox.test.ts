import { describe, expect, it } from "vitest";
import {
  cannedRepliesFor,
  hrefWithParams,
  mailtoReplyHref,
  parseFeedbackRatingFilter,
  parseReportContent,
  reportContentLabel,
  senderLabel,
  statusTabs,
  sumStatusCounts,
  truncateText,
} from "./support-inbox";
import { maskEmail } from "./utils";

describe("hrefWithParams", () => {
  it("drops empty values and page", () => {
    expect(hrefWithParams("/reports", { q: " dua ", page: "3", status: "", from: undefined })).toBe(
      "/reports?q=dua",
    );
    expect(hrefWithParams("/reports", {})).toBe("/reports");
  });
});

describe("statusTabs", () => {
  it("swaps only status and keeps other filters", () => {
    const tabs = statusTabs(
      "/reports",
      [
        { id: "open", label: "Open", count: 3 },
        { id: "", label: "All" },
      ],
      { q: "x", status: "spam", issueType: "typo", page: "2" },
    );
    expect(tabs).toEqual([
      { id: "open", label: "Open", count: 3, href: "/reports?q=x&status=open&issueType=typo" },
      { id: "", label: "All", href: "/reports?q=x&issueType=typo" },
    ]);
  });
});

describe("sumStatusCounts", () => {
  const rows = [
    { status: "pending", count: 2 },
    { status: "in_review", count: "3" },
    { status: "spam", count: 7 },
  ];
  it("sums all rows or only the listed statuses", () => {
    expect(sumStatusCounts(rows)).toBe(12);
    expect(sumStatusCounts(rows, ["pending", "in_review", "in_progress"])).toBe(5);
  });
});

describe("parseReportContent", () => {
  it("reads the known fields", () => {
    const view = parseReportContent({
      kind: "dua",
      contentId: 42,
      route: "/duas/42",
      locale: "en",
      snapshot: { title: " Morning ", arabic: "اللهم", reference: "" },
    });
    expect(view).toEqual({
      kind: "dua",
      contentId: "42",
      parentId: null,
      route: "/duas/42",
      locale: "en",
      snapshot: {
        title: "Morning",
        arabic: "اللهم",
        transliteration: null,
        translation: null,
        reference: null,
      },
    });
  });

  it("tolerates malformed jsonb", () => {
    for (const bad of [null, "text", [1, 2], { kind: { nested: true }, snapshot: "x" }]) {
      const view = parseReportContent(bad);
      expect(view.kind).toBeNull();
      expect(view.snapshot.title).toBeNull();
    }
  });
});

describe("reportContentLabel", () => {
  it("joins kind and title", () => {
    expect(reportContentLabel("quran_ayah", "2:255")).toBe("quran ayah · 2:255");
    expect(reportContentLabel(null, "Title")).toBe("Title");
    expect(reportContentLabel("dua", null)).toBe("dua");
    expect(reportContentLabel(null, null)).toBe("—");
  });
});

describe("truncateText", () => {
  it("trims, shortens and dashes empties", () => {
    expect(truncateText("  abcdef ", 3)).toBe("abc…");
    expect(truncateText("abc", 3)).toBe("abc");
    expect(truncateText("  ", 3)).toBe("—");
    expect(truncateText(null, 3)).toBe("—");
  });
});

describe("mailtoReplyHref", () => {
  it("builds a reply link with an encoded subject", () => {
    expect(mailtoReplyHref(" a.b@example.com ", "Re: Munib & you")).toBe(
      "mailto:a.b@example.com?subject=Re%3A%20Munib%20%26%20you",
    );
  });

  it("refuses addresses that could inject mailto params", () => {
    for (const bad of [
      "a@example.com?cc=x@evil.com",
      "a@example.com&bcc=x@evil.com",
      "a b@example.com",
      "no-at-sign",
      "a@nodot",
    ]) {
      expect(mailtoReplyHref(bad, "s")).toBeNull();
    }
  });
});

describe("senderLabel", () => {
  it("masks linked emails and labels guests and devices", () => {
    expect(
      senderLabel({ userId: "u1", userEmail: "alice@example.com", deviceId: "d" }, maskEmail),
    ).toBe("al***@example.com");
    expect(
      senderLabel({ userId: "0123456789abcdef", userEmail: null, deviceId: "d" }, maskEmail),
    ).toBe("Guest · 01234567");
    expect(
      senderLabel(
        {
          userId: "0123456789abcdef",
          userEmail: `deleted_${"a".repeat(32)}_closed`,
          deviceId: "d",
        },
        maskEmail,
      ),
    ).toBe("Closed account · 01234567");
    expect(
      senderLabel({ userId: null, userEmail: null, deviceId: "x".repeat(20) }, maskEmail),
    ).toBe(`${"x".repeat(16)}…`);
  });
});

describe("cannedRepliesFor", () => {
  it("puts context-tagged replies first, keeping order", () => {
    const replies = [
      { id: 1, tags: ["sync"] },
      { id: 2, tags: ["Reports"] },
      { id: 3, tags: null },
      { id: 4, tags: ["reports", "push"] },
    ];
    expect(cannedRepliesFor(replies, ["reports"]).map((r) => r.id)).toEqual([2, 4, 1, 3]);
  });
});

describe("parseFeedbackRatingFilter", () => {
  it("parses exact and low ratings", () => {
    expect(parseFeedbackRatingFilter("4")).toEqual({ rating: 4 });
    expect(parseFeedbackRatingFilter("low")).toEqual({ maxRating: 2 });
    expect(parseFeedbackRatingFilter("9")).toEqual({});
    expect(parseFeedbackRatingFilter(undefined)).toEqual({});
  });
});
