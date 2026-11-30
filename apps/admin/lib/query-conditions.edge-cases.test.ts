import { describe, expect, it } from "vitest";
import {
  containsPattern,
  escapeLike,
  isUuid,
  MAX_SEARCH_LENGTH,
  normalizeSearchTerm,
} from "./query-conditions";

describe("query-conditions edge cases", () => {
  it("caps the raw text before escaping, so an escape is never cut in half", () => {
    const pattern = containsPattern("%".repeat(MAX_SEARCH_LENGTH + 10));
    // 200 literal percent signs, each escaped, between the two wildcards.
    expect(pattern).toBe(`%${"\\%".repeat(MAX_SEARCH_LENGTH)}%`);
  });

  it("escapes a trailing backslash so it cannot escape the closing wildcard", () => {
    expect(containsPattern("abc\\")).toBe("%abc\\\\%");
    expect(escapeLike("plain text")).toBe("plain text");
  });

  it("trims before capping and again after (no trailing space left by the cut)", () => {
    const raw = `   ${"a".repeat(MAX_SEARCH_LENGTH - 1)} tail`;
    expect(normalizeSearchTerm(raw)).toBe("a".repeat(MAX_SEARCH_LENGTH - 1));
    expect(normalizeSearchTerm(null)).toBeUndefined();
  });

  it("rejects UUID look-alikes that would break a uuid column bind", () => {
    expect(isUuid("3f2504e04f8941d39a0c0305e82c3301")).toBe(false); // no dashes
    expect(isUuid("{3f2504e0-4f89-41d3-9a0c-0305e82c3301}")).toBe(false); // braces
    expect(isUuid("3f2504e0-4f89-41d3-9a0c-0305e82c3301 OR 1=1")).toBe(false);
    expect(isUuid("3f2504e0-4f89-41d3-9a0c-0305e82c3301\n3f2504e0")).toBe(false);
  });
});
