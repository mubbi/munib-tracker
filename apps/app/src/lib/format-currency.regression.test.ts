import { formatNumberInput } from "./format-currency";

/**
 * Regression: with maxFractionDigits 0 (integer fields such as the Qaza
 * calculator, Fidyah days, Khatm targets) the fractional digits were dropped
 * but the decimal separator was kept, so typing "4.7" produced "4.".
 */
describe("formatNumberInput on integer-only fields", () => {
  it("drops the separator and the fraction", () => {
    expect(formatNumberInput("4.7", 0)).toBe("4");
    expect(formatNumberInput("4.", 0)).toBe("4");
    expect(formatNumberInput("1234.56", 0)).toBe("1,234");
    expect(formatNumberInput("007", 0)).toBe("7");
    expect(formatNumberInput(".5", 0)).toBe("");
    expect(formatNumberInput(".", 0)).toBe("");
  });

  it("honours the locale's separators", () => {
    expect(formatNumberInput("1.234,5", 0, "dot_comma")).toBe("1.234");
    expect(formatNumberInput("12,", 0, "space_comma")).toBe("12");
    expect(formatNumberInput("1 234.9", 0, "space_dot")).toBe("1 234");
  });

  it("still keeps decimals where fractions are allowed", () => {
    expect(formatNumberInput("4.", 2)).toBe("4.");
    expect(formatNumberInput("4.789", 2)).toBe("4.78");
    expect(formatNumberInput("1234.5")).toBe("1,234.5");
  });
});
