import { describe, expect, it } from "vitest";
import {
  ERROR_SNIPPET_LENGTH,
  failureRate,
  fillDailyOutcomes,
  normalizeDeliveryError,
  OVERDUE_ALERT_THRESHOLD,
  pipelineHealth,
} from "./delivery-health";

const base = { pending: 3, overdue: 0, stuck: 0, delivered24h: 100, failed24h: 1 };

describe("pipelineHealth", () => {
  it("is healthy with a low failure rate and no backlog", () => {
    expect(pipelineHealth(base)).toBe("healthy");
  });

  it("degrades on any overdue job or a high failure rate", () => {
    expect(pipelineHealth({ ...base, overdue: 1 })).toBe("degraded");
    expect(pipelineHealth({ ...base, failed24h: 10 })).toBe("degraded");
  });

  it("fails on a large backlog or stuck jobs", () => {
    expect(pipelineHealth({ ...base, overdue: OVERDUE_ALERT_THRESHOLD })).toBe("failing");
    expect(pipelineHealth({ ...base, stuck: 1 })).toBe("failing");
  });

  it("is idle with no traffic", () => {
    expect(
      pipelineHealth({ pending: 0, overdue: 0, stuck: 0, delivered24h: 0, failed24h: 0 }),
    ).toBe("idle");
  });
});

describe("failureRate", () => {
  it("is null when nothing finished", () => {
    expect(failureRate({ delivered24h: 0, failed24h: 0 })).toBeNull();
    expect(failureRate({ delivered24h: 3, failed24h: 1 })).toBe(0.25);
  });
});

describe("normalizeDeliveryError", () => {
  it("folds ids and numbers so the same error groups together", () => {
    expect(normalizeDeliveryError("APNs 410 for token 9f86d081884c7d659a2feaa0c55ad015")).toBe(
      "APNs # for token #",
    );
    expect(normalizeDeliveryError("Expo ticket 3a1c6b2e-1d4f-4c1a-9b7e-2f0d8e6a5c11 failed")).toBe(
      "Expo ticket # failed",
    );
    expect(normalizeDeliveryError("x".repeat(500))).toHaveLength(ERROR_SNIPPET_LENGTH);
  });
});

describe("fillDailyOutcomes", () => {
  it("zero-fills missing days", () => {
    const since = new Date("2026-12-01T00:00:00Z");
    expect(fillDailyOutcomes([{ day: "2026-12-02", delivered: "5", failed: 1 }], since, 3)).toEqual(
      [
        { day: "2026-12-01", delivered: 0, failed: 0 },
        { day: "2026-12-02", delivered: 5, failed: 1 },
        { day: "2026-12-03", delivered: 0, failed: 0 },
      ],
    );
  });
});
