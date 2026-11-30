import { describe, expect, it } from "vitest";
import { parseApiHealthBody } from "./platform";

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
