import pg from "pg";
import { describe, expect, it } from "vitest";

describe("admin pg connection defaults", () => {
  it("serialises raw Date params in UTC (product timestamps are UTC without a zone)", async () => {
    await import("./db");
    expect(pg.defaults.parseInputDatesAsUTC).toBe(true);
  });
});
