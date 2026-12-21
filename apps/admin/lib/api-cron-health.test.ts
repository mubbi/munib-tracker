import { API_CRON_JOB_IDS } from "@munib-tracker/shared/admin-ops";
import { describe, expect, it } from "vitest";
import { type ApiCronRun, describeApiCronJobs, formatStaleAfter } from "./api-cron-health";

const NOW = new Date("2026-12-22T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const run = (bucketId: string, status: string, ago: number): ApiCronRun => ({
  bucketId,
  status,
  startedAt: minutesAgo(ago),
  durationMs: 120,
  errorMessage: status === "ok" ? null : "boom",
});

describe("describeApiCronJobs", () => {
  it("reports every known job, by last run status and age", () => {
    const jobs = describeApiCronJobs(
      [
        run("api:surface-push-dispatch", "ok", 2),
        run("api:live-activity-dispatch", "error", 3),
        run("api:guest-retention", "ok", 27 * 60),
        run("api:unknown", "ok", 1),
      ],
      [run("api:surface-push-dispatch", "error", 600)],
      NOW,
    );
    expect(jobs.map((j) => j.id)).toEqual(API_CRON_JOB_IDS);
    const state = Object.fromEntries(jobs.map((j) => [j.id, j.state]));
    expect(state).toMatchObject({
      "api:surface-push-dispatch": "ok",
      "api:live-activity-dispatch": "error",
      "api:guest-retention": "stale",
      "api:family-digest": "never",
    });
    expect(jobs[0]?.lastError?.errorMessage).toBe("boom");
  });
});

describe("formatStaleAfter", () => {
  it("picks minutes, hours or days", () => {
    expect(formatStaleAfter(30)).toBe("30 min");
    expect(formatStaleAfter(26 * 60)).toBe("26 h");
    expect(formatStaleAfter(8 * 24 * 60)).toBe("8 d");
  });
});
