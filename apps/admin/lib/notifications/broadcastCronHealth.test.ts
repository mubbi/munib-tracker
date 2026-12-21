import { describe, expect, it } from "vitest";
import { BROADCAST_CRON_STALE_AFTER_MS, broadcastCronHealth } from "./broadcastCronHealth";

const NOW = new Date("2026-12-21T12:00:00Z");
const recent = { startedAt: new Date(NOW.getTime() - 5 * 60_000), status: "ok" };
const healthy = { disabled: false, secretConfigured: true, lastRun: recent, now: NOW };

describe("broadcastCronHealth", () => {
  it("is ok after a recent successful run", () => {
    expect(broadcastCronHealth(healthy)).toEqual({ state: "ok", problem: null });
  });

  it.each([
    [{ disabled: true }, "disabled"],
    [{ secretConfigured: false }, "unconfigured"],
    [{ lastRun: null }, "never_ran"],
    [{ lastRun: { ...recent, status: "error" } }, "failing"],
    [
      {
        lastRun: {
          ...recent,
          startedAt: new Date(NOW.getTime() - BROADCAST_CRON_STALE_AFTER_MS - 1),
        },
      },
      "stale",
    ],
  ] as const)("flags %o as %s with a message", (overrides, state) => {
    const health = broadcastCronHealth({ ...healthy, ...overrides });
    expect(health.state).toBe(state);
    expect(health.problem).toMatch(/cron/i);
  });

  it("reports the kill switch before anything else", () => {
    expect(
      broadcastCronHealth({ disabled: true, secretConfigured: false, lastRun: null, now: NOW })
        .state,
    ).toBe("disabled");
  });
});
