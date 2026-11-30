import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSignerDurationSeconds } from "./production-warnings";

/**
 * Defensive guards in `parseSignerDurationSeconds` that the signer grammar
 * cannot reach today (every unit the regex accepts has a millisecond factor,
 * and the amount group always captures). They exist so that a future drift
 * between the regex and the unit table fails closed (`null`, i.e. the default
 * TTL) instead of signing with `NaN`. Simulated by feeding the grammar's
 * `exec` a match it would never produce; every other regex runs for real.
 */
describe("parseSignerDurationSeconds drift guards", () => {
  const realExec = RegExp.prototype.exec;

  /** Overrides only the signer grammar's match (the `^(-?…` duration regex). */
  function fakeSignerMatch(groups: Array<string | undefined>) {
    vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (this: RegExp, input: string) {
      if (this.source.startsWith("^(-?")) {
        return Object.assign([input, ...groups], { index: 0, input }) as RegExpExecArray;
      }
      return realExec.call(this, input);
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null for a unit the millisecond table does not know", () => {
    fakeSignerMatch(["3", "fortnights"]);
    expect(parseSignerDurationSeconds("3 fortnights")).toBeNull();
  });

  it("returns null when the amount group is missing", () => {
    fakeSignerMatch([undefined, "s"]);
    expect(parseSignerDurationSeconds("s")).toBeNull();
  });

  it("still parses real values once the grammar is restored", () => {
    expect(parseSignerDurationSeconds("2 mins")).toBe(120);
  });
});
