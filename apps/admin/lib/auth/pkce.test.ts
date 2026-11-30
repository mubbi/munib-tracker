import { describe, expect, it } from "vitest";
import { createPkceVerifier, isPlausiblePkceVerifier, pkceChallengeS256 } from "./pkce";

describe("PKCE (S256)", () => {
  it("matches the RFC 7636 appendix B example", () => {
    expect(pkceChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("creates fresh, well-formed verifiers", () => {
    const a = createPkceVerifier();
    const b = createPkceVerifier();
    expect(a).not.toBe(b);
    expect(isPlausiblePkceVerifier(a)).toBe(true);
    expect(isPlausiblePkceVerifier("short")).toBe(false);
    expect(isPlausiblePkceVerifier(undefined)).toBe(false);
  });
});
