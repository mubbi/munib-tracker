import { afterEach, describe, expect, it, vi } from "vitest";

import type { MirathInput } from "../types";

/**
 * No real input breaks the "shares sum to 1" invariant, so the final total is
 * corrupted here: the engine computes it as `add(sum(shares), unallocated ?? ZERO)`,
 * the only `add` call whose right operand is the `ZERO` constant itself.
 */
const corrupt = vi.hoisted(() => ({ mode: "off" as "off" | "invariant" | "crash" }));

vi.mock("../rational", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../rational")>();
  return {
    ...actual,
    add: (a: import("../rational").Rational, b: import("../rational").Rational) => {
      if (corrupt.mode === "crash") throw new TypeError("unrelated engine bug");
      const result = actual.add(a, b);
      if (corrupt.mode === "invariant" && b === actual.ZERO) {
        return actual.add(result, actual.rat(1, 12));
      }
      return result;
    },
  };
});

const { calculateAllSchools, calculateMirath } = await import("../engine");

const input = (extra: Partial<MirathInput> = {}): MirathInput => ({
  school: "hanafi",
  deceased: { gender: "male" },
  heirs: { wife: 1, son: 1, daughter: 1 },
  ...extra,
});

afterEach(() => {
  corrupt.mode = "off";
});

describe("calculateMirath — invariant breach", () => {
  it("distributes normally while the computation is intact (control)", () => {
    const result = calculateMirath(input());
    expect(result.outcome).toBe("distributed");
    expect(result.issues).toEqual([]);
  });

  it("reports outcome invalid with an internal_error issue instead of throwing", () => {
    corrupt.mode = "invariant";
    const result = calculateMirath(input());
    expect(result).toMatchObject({
      school: "hanafi",
      outcome: "invalid",
      issues: [{ code: "internal_error" }],
      heirs: [],
      asl: BigInt(1),
      tashihBase: BigInt(1),
      awl: false,
      radd: false,
      specialCases: [],
      steps: [{ code: "validate", data: { ok: false } }],
    });
    expect(result.estate).toBeUndefined();
    expect(result.unallocated).toBeUndefined();
  });

  it("still reports the net estate and the school's params on the invalid result", () => {
    corrupt.mode = "invariant";
    const result = calculateMirath(
      input({
        school: "shafii",
        estate: { gross: 12_000, funeral: 1_000, debts: 1_000, bequests: 0, currency: "USD" },
      }),
    );
    expect(result.outcome).toBe("invalid");
    expect(result.school).toBe("shafii");
    expect(result.estate).toMatchObject({ net: 10_000, distributable: 10_000 });
    // No amounts are handed out when the shares are known to be wrong.
    expect(result.heirs).toEqual([]);
    expect(result.params).toEqual(calculateMirath(input({ school: "shafii" })).params);
  });

  it("does not take down calculateAllSchools", () => {
    corrupt.mode = "invariant";
    const all = calculateAllSchools({
      deceased: { gender: "male" },
      heirs: { wife: 1, son: 1, daughter: 1 },
    });
    for (const [school, result] of Object.entries(all)) {
      expect(result.school).toBe(school);
      expect(result.outcome).toBe("invalid");
      expect(result.issues).toEqual([{ code: "internal_error" }]);
    }
  });

  it("rethrows errors that are not invariant breaches", () => {
    corrupt.mode = "crash";
    expect(() => calculateMirath(input())).toThrow(TypeError);
    expect(() => calculateMirath(input())).toThrow("unrelated engine bug");
  });
});
