import { describe, expect, it } from "vitest";
import { ACTION_NOTICE_MESSAGES, resolveActionNotice, withNoticeParam } from "./action-notices";

describe("withNoticeParam", () => {
  it("adds ?done and drops a stale error / earlier notice", () => {
    expect(withNoticeParam("/users/abc?error=forbidden&done=saved&tab=x", "session_revoked")).toBe(
      "/users/abc?tab=x&done=session_revoked",
    );
  });

  it("writes non-negative integer counters", () => {
    expect(withNoticeParam("/users/abc", "test_push", { sent: 2.7, failed: -1 })).toBe(
      "/users/abc?done=test_push&sent=2&failed=0",
    );
  });
});

describe("resolveActionNotice", () => {
  it("maps known codes to fixed messages", () => {
    expect(resolveActionNotice({ done: "saved" })).toEqual({
      message: ACTION_NOTICE_MESSAGES.saved,
      tone: "success",
    });
    expect(resolveActionNotice({ done: ["media_deleted", "saved"] })?.message).toBe(
      ACTION_NOTICE_MESSAGES.media_deleted,
    );
  });

  it("ignores unknown codes and prototype keys (never echoes the URL)", () => {
    expect(resolveActionNotice({ done: "<script>alert(1)</script>" })).toBeNull();
    expect(resolveActionNotice({ done: "toString" })).toBeNull();
    expect(resolveActionNotice({})).toBeNull();
  });

  it("summarises test-push counters", () => {
    expect(resolveActionNotice({ done: "test_push", sent: "1", failed: "0" })).toEqual({
      message: "Test push sent to 1 device.",
      tone: "success",
    });
    expect(resolveActionNotice({ done: "test_push", sent: "2", failed: "1" })).toEqual({
      message: "Test push sent to 2 devices; 1 device failed.",
      tone: "warning",
    });
    expect(resolveActionNotice({ done: "test_push", sent: "x", failed: "-3" })?.tone).toBe(
      "warning",
    );
  });
});

describe("reports_bulk_updated notice", () => {
  it("states how many reports changed (numbers only)", () => {
    expect(resolveActionNotice({ done: "reports_bulk_updated", sent: "3" })).toEqual({
      message: "3 reports updated.",
      tone: "success",
    });
    expect(resolveActionNotice({ done: "reports_bulk_updated", sent: "1" })?.message).toBe(
      "1 report updated.",
    );
    expect(resolveActionNotice({ done: "reports_bulk_updated", sent: "<b>9</b>" })).toEqual({
      message: "0 reports updated.",
      tone: "warning",
    });
  });

  it("is written with withNoticeParam", () => {
    expect(
      withNoticeParam("/reports?content=dua:x&error=x", "reports_bulk_updated", { sent: 4 }),
    ).toBe("/reports?content=dua%3Ax&done=reports_bulk_updated&sent=4");
  });
});

describe("message notices", () => {
  it("confirms an inbox-only message", () => {
    expect(resolveActionNotice({ done: "message_sent" })?.tone).toBe("success");
  });

  it("summarises pushed messages, warning on failures or no devices", () => {
    expect(resolveActionNotice({ done: "message_pushed", sent: "2", failed: "0" })).toEqual({
      message: "Message added to the in-app inbox and pushed to 2 devices.",
      tone: "success",
    });
    expect(resolveActionNotice({ done: "message_pushed", sent: "1", failed: "1" })).toEqual({
      message: "Message added to the in-app inbox and pushed to 1 device; 1 device failed.",
      tone: "warning",
    });
    expect(resolveActionNotice({ done: "message_pushed", sent: "0", failed: "0" })?.tone).toBe(
      "warning",
    );
  });

  it("treats missing or malformed push counters as zero", () => {
    expect(resolveActionNotice({ done: "message_pushed" })).toEqual({
      message: "Message added to the in-app inbox. No push sent — this user has no push tokens.",
      tone: "warning",
    });
    expect(resolveActionNotice({ done: "message_pushed", sent: "x", failed: "2" })).toEqual({
      message: "Message added to the in-app inbox and pushed to 0 devices; 2 devices failed.",
      tone: "warning",
    });
  });
});

describe("feedback_bulk_updated notice", () => {
  it("counts the rows marked reviewed and warns when none changed", () => {
    expect(resolveActionNotice({ done: "feedback_bulk_updated", sent: "2" })).toEqual({
      message: "2 feedback entries marked reviewed.",
      tone: "success",
    });
    expect(resolveActionNotice({ done: "feedback_bulk_updated", sent: "1" })?.message).toBe(
      "1 feedback entry marked reviewed.",
    );
    expect(resolveActionNotice({ done: "feedback_bulk_updated", sent: "0" })?.tone).toBe("warning");
    expect(resolveActionNotice({ done: "feedback_bulk_updated" })).toEqual({
      message: "Nothing changed — the selected feedback was already triaged.",
      tone: "warning",
    });
  });
});
