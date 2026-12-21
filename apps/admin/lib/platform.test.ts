import { describe, expect, it } from "vitest";
import {
  CRON_STALE_AFTER_MS,
  describeCronHealth,
  isApiHealthy,
  parseApiHealthBody,
} from "./platform";

describe("parseApiHealthBody", () => {
  it("reads the status-only body the API returns", () => {
    expect(parseApiHealthBody('{"status":"ok"}')).toBe("ok");
  });

  it("ignores non-JSON or unexpected bodies", () => {
    expect(parseApiHealthBody("<html>")).toBeUndefined();
    expect(parseApiHealthBody('{"status":1}')).toBeUndefined();
    expect(parseApiHealthBody("null")).toBeUndefined();
  });
});

describe("isApiHealthy", () => {
  it("needs a 2xx and status ok", () => {
    expect(isApiHealthy(true, "ok")).toBe(true);
    expect(isApiHealthy(true, "degraded")).toBe(false);
    expect(isApiHealthy(false, "ok")).toBe(false);
  });

  it("rejects a 200 page that is not the API (no JSON status)", () => {
    expect(isApiHealthy(true, parseApiHealthBody("<!doctype html><html></html>"))).toBe(false);
  });
});

describe("describeCronHealth", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const configured = { cronDisabled: false, secretConfigured: true, now };
  const run = (status: string, ageMs: number) => ({
    status,
    startedAt: new Date(now.getTime() - ageMs),
  });

  it("reports config problems first", () => {
    expect(describeCronHealth({ ...configured, cronDisabled: true, latest: null }).state).toBe(
      "disabled",
    );
    expect(
      describeCronHealth({ ...configured, secretConfigured: false, latest: run("ok", 0) }).state,
    ).toBe("unconfigured");
  });

  it("classifies the newest run", () => {
    expect(describeCronHealth({ ...configured, latest: null }).state).toBe("never");
    expect(describeCronHealth({ ...configured, latest: run("error", 60_000) }).state).toBe(
      "failing",
    );
    expect(
      describeCronHealth({ ...configured, latest: run("ok", CRON_STALE_AFTER_MS + 1) }).state,
    ).toBe("stale");
    expect(describeCronHealth({ ...configured, latest: run("ok", 60_000) })).toEqual({
      state: "healthy",
      label: "Running",
      ok: true,
    });
  });
});
