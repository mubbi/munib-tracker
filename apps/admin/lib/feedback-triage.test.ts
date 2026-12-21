import { describe, expect, it } from "vitest";
import {
  APP_FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABELS,
  feedbackAttentionSince,
  feedbackStatusVariant,
  parseFeedbackStatusFilter,
} from "./feedback-triage";

describe("feedback triage", () => {
  it("labels every status and gives unknown values a warning badge", () => {
    for (const status of APP_FEEDBACK_STATUSES) {
      expect(FEEDBACK_STATUS_LABELS[status]).toBeTruthy();
      expect(feedbackStatusVariant(status)).not.toBe("warning");
    }
    expect(feedbackStatusVariant("lost")).toBe("warning");
  });

  it("parses the status tab, ignoring unknown values", () => {
    expect(parseFeedbackStatusFilter(" actioned ")).toBe("actioned");
    expect(parseFeedbackStatusFilter("closed")).toBeUndefined();
    expect(parseFeedbackStatusFilter(undefined)).toBeUndefined();
  });

  it("looks back 30 days for the attention badge", () => {
    expect(feedbackAttentionSince(new Date("2026-12-31T00:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});
