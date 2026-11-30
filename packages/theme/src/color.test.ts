import { describe, expect, it } from "vitest";
import { accentColorIds } from "./accents";
import {
  accentOnSurface,
  bestForeground,
  compositeOver,
  contrastMatrix,
  contrastRatio,
  ensureContrastAgainst,
  ensureReadableAccent,
  hexToHsl,
  hexToRgb,
  hslToHex,
  isValidHex,
  normalizeHex,
  normalizeHexForPicker,
  relativeLuminance,
  rgbToHex,
  stripHexAlpha,
} from "./color";
import { resolveTheme } from "./resolve-theme";

const AA = 4.5;
/** Non-text (graphical) contrast per WCAG 1.4.11. */
const UI = 3;
/** Munib page backgrounds. */
const LIGHT_BG = "#F5F0E6";
const DARK_BG = "#152921";

describe.concurrent("accent contrast (WCAG AA)", () => {
  for (const id of accentColorIds) {
    for (const mode of ["light", "dark"] as const) {
      it(`${id}/${mode}: accentForeground reads on the accent fill`, () => {
        const c = resolveTheme(mode, null, id);
        expect(contrastRatio(c.accentForeground, c.accent)).toBeGreaterThanOrEqual(AA);
      });

      it(`${id}/${mode}: accentText reads on background and card`, () => {
        const c = resolveTheme(mode, null, id);
        expect(contrastRatio(c.accentText, c.background)).toBeGreaterThanOrEqual(AA);
        expect(contrastRatio(c.accentText, c.card)).toBeGreaterThanOrEqual(AA);
      });
    }
  }
});

describe.concurrent("accentOnSurface", () => {
  it("returns the colour unchanged when it already passes", () => {
    expect(accentOnSurface("#152921", "#FFFFFF")).toBe("#152921");
  });

  it("darkens a low-contrast colour on a light surface until it passes", () => {
    const out = accentOnSurface("#D9A343", "#FFFCF7"); // warning on light card
    expect(contrastRatio(out, "#FFFCF7")).toBeGreaterThanOrEqual(AA);
  });

  it("lightens a low-contrast colour on a dark surface until it passes", () => {
    const out = accentOnSurface("#2A453C", "#152921");
    expect(contrastRatio(out, "#152921")).toBeGreaterThanOrEqual(AA);
  });
});

describe.concurrent("ensureContrastAgainst", () => {
  it("returns a vibrant mid-tone accent unchanged (already visible)", () => {
    expect(ensureContrastAgainst("#1565C0", LIGHT_BG).toLowerCase()).toBe("#1565c0");
    expect(ensureContrastAgainst("#FBBF24", DARK_BG).toLowerCase()).toBe("#fbbf24");
  });

  it("darkens a near-white custom accent on the light background", () => {
    const out = ensureContrastAgainst("#FFFFFF", LIGHT_BG);
    expect(out.toLowerCase()).not.toBe("#ffffff");
    expect(contrastRatio(out, LIGHT_BG)).toBeGreaterThanOrEqual(UI);
  });

  it("lightens a near-black custom accent on the dark background", () => {
    const out = ensureContrastAgainst("#000000", DARK_BG);
    expect(out.toLowerCase()).not.toBe("#000000");
    expect(contrastRatio(out, DARK_BG)).toBeGreaterThanOrEqual(UI);
  });

  it("rescues a pale accent that would vanish on the light background", () => {
    const out = ensureContrastAgainst("#FFEAA7", LIGHT_BG);
    expect(contrastRatio(out, LIGHT_BG)).toBeGreaterThanOrEqual(UI);
  });

  it("returns the input untouched when the hex is invalid", () => {
    expect(ensureContrastAgainst("not-a-color", LIGHT_BG)).toBe("not-a-color");
  });
});

describe.concurrent("bestForeground", () => {
  it("picks dark ink on mid-tone gold (where a 0.5 threshold guesses wrong)", () => {
    expect(bestForeground("#B8956A")).toBe("#152921");
  });
  it("picks paper on a deep slate", () => {
    expect(bestForeground("#475569")).toBe("#FFFFFF");
  });
});

describe("hexToRgb", () => {
  it.each([
    [" #0f8 ", { r: 0, g: 255, b: 136 }],
    ["#AbCdEf", { r: 171, g: 205, b: 239 }],
    ["#12345", null],
    ["zzzzzz", null],
  ])("%j -> %j", (hex, expected) => {
    expect(hexToRgb(hex)).toEqual(expected);
  });
});

describe("isValidHex", () => {
  it.each([
    ["#abc", true],
    ["#ggg", false],
  ])("%j -> %s", (hex, expected) => {
    expect(isValidHex(hex)).toBe(expected);
  });
});

describe("normalizeHex", () => {
  it.each([
    ["#AbC", "#aabbcc"],
    ["nope", null],
  ])("%j -> %j", (hex, expected) => {
    expect(normalizeHex(hex)).toBe(expected);
  });
});

describe("rgbToHex", () => {
  it("clamps and rounds channels", () => {
    expect(rgbToHex(-10, 300, 127.6)).toBe("#00ff80");
  });
});

describe("relativeLuminance", () => {
  it.each([
    ["bogus", 0],
    ["#000000", 0],
    ["#ffffff", 1],
  ])("%j -> %f", (hex, expected) => {
    expect(relativeLuminance(hex)).toBeCloseTo(expected);
  });
});

describe("accentOnSurface fallbacks", () => {
  it.each([
    ["an already-passing colour", "#000000", "#ffffff", 4.5, "#000000"],
    ["an invalid colour (treated as black) on a dark surface", "bogus", "#000000", 4.5, "#FFFFFF"],
    ["an unreachable target on a light surface", "#777777", "#ffffff", 22, "#152921"],
    ["an unreachable target on a dark surface", "#777777", "#000000", 22, "#FFFFFF"],
  ])("handles %s", (_label, color, surface, target, expected) => {
    expect(accentOnSurface(color, surface, target)).toBe(expected);
  });
});

describe("ensureContrastAgainst fallbacks", () => {
  it.each([
    ["returns invalid input unchanged", "not-a-colour", LIGHT_BG, 3, "not-a-colour"],
    ["falls back to slate on light backgrounds", "#808080", "#ffffff", 22, "#475569"],
    ["falls back to light slate on dark backgrounds", "#808080", "#000000", 22, "#CBD5E1"],
  ])("%s", (_label, accent, background, minRatio, expected) => {
    expect(ensureContrastAgainst(accent, background, minRatio)).toBe(expected);
  });

  it("lightens dark accents on dark backgrounds until they pass", () => {
    const out = ensureContrastAgainst("#101010", DARK_BG);

    expect(out).not.toBe("#101010");
    expect(contrastRatio(out, DARK_BG)).toBeGreaterThanOrEqual(UI);
  });
});

describe("compositeOver", () => {
  it("blends 50% black over white to mid grey", () => {
    const rgb = hexToRgb(compositeOver("#000000", 0.5, "#FFFFFF"));
    expect(rgb?.r).toBeGreaterThanOrEqual(127);
    expect(rgb?.r).toBeLessThanOrEqual(129);
  });

  it("returns the background at alpha 0 and the foreground at alpha 1", () => {
    expect(compositeOver("#123456", 0, "#ABCDEF")).toBe("#abcdef");
    expect(compositeOver("#123456", 1, "#ABCDEF")).toBe("#123456");
  });

  it("falls back to the background for invalid input", () => {
    expect(compositeOver("nope", 0.5, "#FFFFFF")).toBe("#FFFFFF");
  });
});

describe("contrastMatrix", () => {
  it("returns only the pairs below their minimum", () => {
    const failures = contrastMatrix([
      { label: "black on white", foreground: "#000000", background: "#FFFFFF", min: 4.5 },
      { label: "grey on white", foreground: "#BBBBBB", background: "#FFFFFF", min: 4.5 },
    ]);
    expect(failures.map((f) => f.label)).toEqual(["grey on white"]);
    expect(failures[0]?.ratio).toBeLessThan(4.5);
  });
});

describe("hexToHsl / hslToHex", () => {
  it("round-trips primary and mixed colours", () => {
    // One colour per 60° hue sextant (incl. red-side magenta, whose hue wraps
    // from negative to 300–360).
    for (const hex of [
      "#ff0000",
      "#80ff00",
      "#00ff00",
      "#00ffff",
      "#0080ff",
      "#0000ff",
      "#ff00ff",
      "#ff0080",
      "#0c390f",
      "#d4a017",
      "#808080",
    ]) {
      const hsl = hexToHsl(hex);
      expect(hsl).not.toBeNull();
      if (hsl) expect(hslToHex(hsl.h, hsl.s, hsl.l)).toBe(hex);
    }
  });

  it("returns null for invalid hex", () => {
    expect(hexToHsl("nope")).toBeNull();
  });
});

describe("ensureReadableAccent", () => {
  const darkSurfaces = ["#152921", "#1E3830"];
  const lightSurfaces = ["#F5F0E6", "#FFFDF9"];

  it("returns a passing accent unchanged (normalised)", () => {
    expect(ensureReadableAccent("#3B82F6", darkSurfaces)).toBe("#3b82f6");
  });

  it("lightens a deep green on the dark page without greying it out", () => {
    const out = ensureReadableAccent("#0C390F", darkSurfaces);
    for (const s of darkSurfaces) expect(contrastRatio(out, s)).toBeGreaterThanOrEqual(3);
    const before = hexToHsl("#0C390F");
    const after = hexToHsl(out);
    expect(after?.h).toBeCloseTo(before?.h ?? 0, 0);
    expect(after?.s).toBeCloseTo(before?.s ?? 0, 1);
    expect(after?.l).toBeGreaterThan(before?.l ?? 1);
  });

  it("darkens a pale accent on the light page", () => {
    const out = ensureReadableAccent("#FDE68A", lightSurfaces);
    for (const s of lightSurfaces) expect(contrastRatio(out, s)).toBeGreaterThanOrEqual(3);
    expect(hexToHsl(out)?.l).toBeLessThan(hexToHsl("#FDE68A")?.l ?? 0);
  });

  it("falls back to equal-channel nudging when no lightness clears every surface", () => {
    // Pure black fails on black and pure white fails on white, so the HSL
    // search has nothing to land on.
    // Grey misses 5:1 on white (≈3.9), and neither black nor white clears 5:1
    // on both surfaces.
    const mixed = ["#ffffff", "#000000"];
    const out = ensureReadableAccent("#808080", mixed, 5);
    expect(out).toBe(ensureContrastAgainst("#808080", "#ffffff", 5));
    expect(contrastRatio(out, "#ffffff")).toBeGreaterThanOrEqual(5);
  });

  it("passes invalid input and empty surfaces through", () => {
    expect(ensureReadableAccent("nope", darkSurfaces)).toBe("nope");
    expect(ensureReadableAccent("#0C390F", [])).toBe("#0C390F");
  });
});

describe("alpha, invalid colours and hue wrap-around (PKG-19)", () => {
  it.each([
    ["#ff00ff80", "#ff00ff"],
    ["#f0f8", "#f0f"],
    ["ff00ff80", "ff00ff"],
    ["#123456", "#123456"],
    ["nope", "nope"],
  ])("stripHexAlpha(%j) -> %j", (input, expected) => {
    expect(stripHexAlpha(input)).toBe(expected);
  });

  it("normalizeHexForPicker drops alpha and falls back to black", () => {
    expect(normalizeHexForPicker("#11223344")).toBe("#112233");
    expect(normalizeHexForPicker("#abcd")).toBe("#aabbcc");
    expect(normalizeHexForPicker("garbage")).toBe("#000000");
  });

  it("judges an #RRGGBBAA accent as its opaque colour instead of passing it through", () => {
    const out = ensureContrastAgainst("#ffffff80", LIGHT_BG);
    expect(out).not.toBe("#ffffff80");
    expect(contrastRatio(out, LIGHT_BG)).toBeGreaterThanOrEqual(UI);
    expect(ensureReadableAccent("#3B82F680", ["#0b1411"])).toBe(
      ensureReadableAccent("#3B82F6", ["#0b1411"]),
    );
  });

  it("wraps negative and >360 hues instead of falling into the red sextant", () => {
    expect(hslToHex(-30, 1, 0.5)).toBe(hslToHex(330, 1, 0.5));
    expect(hslToHex(-30, 1, 0.5)).toBe("#ff0080");
    expect(hslToHex(390, 1, 0.5)).toBe(hslToHex(30, 1, 0.5));
    expect(hslToHex(Number.NaN, 1, 0.5)).toBe("#ff0000");
    expect(hslToHex(120, 2, 0.5)).toBe("#00ff00");
  });

  it("contrastMatrix fails a pair with a typo instead of measuring it as black", () => {
    const failures = contrastMatrix([
      { label: "typo", foreground: "#fffff", background: "#000000", min: 4.5 },
      { label: "ok", foreground: "#ffffff", background: "#000000", min: 4.5 },
    ]);
    expect(failures).toEqual([
      {
        label: "typo",
        foreground: "#fffff",
        background: "#000000",
        min: 4.5,
        ratio: 1,
        invalid: true,
      },
    ]);
  });
});
