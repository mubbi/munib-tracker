import { describe, expect, it } from "vitest";
import {
  API_CRON_JOB_IDS,
  INBOX_READ_RETENTION_DAYS,
  INBOX_UNREAD_RETENTION_DAYS,
  inboxRetentionCutoffs,
  isAppFeedbackStatus,
} from "./admin-ops";

describe("admin ops contracts", () => {
  it("recognises feedback statuses", () => {
    expect(isAppFeedbackStatus("reviewed")).toBe(true);
    expect(isAppFeedbackStatus("closed")).toBe(false);
    expect(isAppFeedbackStatus(undefined)).toBe(false);
  });

  it("computes inbox cut-offs from the retention windows", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    const { readBefore, allBefore } = inboxRetentionCutoffs(now);
    expect(readBefore.toISOString()).toBe("2026-09-23T00:00:00.000Z");
    expect(allBefore.toISOString()).toBe("2026-06-25T00:00:00.000Z");
    expect(INBOX_UNREAD_RETENTION_DAYS).toBeGreaterThan(INBOX_READ_RETENTION_DAYS);
  });

  it("namespaces API cron ids apart from the admin bucket", () => {
    expect(API_CRON_JOB_IDS.every((id) => id.startsWith("api:"))).toBe(true);
  });
});
