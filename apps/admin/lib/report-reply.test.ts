import { describe, expect, it } from "vitest";
import { ACTION_ERROR_MESSAGES } from "./action-errors";
import {
  parseReportReply,
  REPORT_REPLY_MAX,
  REPORT_REPLY_TITLE_DEFAULT,
  REPORT_REPLY_TITLE_MAX,
  reportReplyDedupeKey,
  reportReplyRouteData,
} from "./report-reply";

describe("parseReportReply", () => {
  it("defaults the title and reads the push flag", () => {
    expect(parseReportReply({ reply: " Fixed — thank you! \r\n", push: "on" })).toEqual({
      ok: true,
      value: { title: REPORT_REPLY_TITLE_DEFAULT, reply: "Fixed — thank you!", push: true },
    });
    expect(parseReportReply({ title: "Thanks", reply: "Done" })).toEqual({
      ok: true,
      value: { title: "Thanks", reply: "Done", push: false },
    });
  });

  it("rejects empty or oversized input instead of truncating", () => {
    expect(parseReportReply({ reply: "   " })).toEqual({ ok: false });
    expect(parseReportReply({ reply: "x".repeat(REPORT_REPLY_MAX + 1) })).toEqual({ ok: false });
    expect(
      parseReportReply({ title: "t".repeat(REPORT_REPLY_TITLE_MAX + 1), reply: "ok" }),
    ).toEqual({ ok: false });
  });
});

describe("report reply inbox row", () => {
  it("opens My reports and names the report", () => {
    expect(reportReplyRouteData("r1")).toEqual({
      href: "/settings/my-reports",
      source: "report_reply",
      reportId: "r1",
    });
  });

  it("gives every send its own dedupe key", () => {
    expect(reportReplyDedupeKey("r1", "a")).not.toBe(reportReplyDedupeKey("r1", "b"));
  });
});

describe("invalid_reply error text", () => {
  it("states the same limits the parser enforces", () => {
    expect(ACTION_ERROR_MESSAGES.invalid_reply).toContain(`${REPORT_REPLY_TITLE_MAX} characters`);
    expect(ACTION_ERROR_MESSAGES.invalid_reply).toContain(REPORT_REPLY_MAX.toLocaleString("en-US"));
  });
});
