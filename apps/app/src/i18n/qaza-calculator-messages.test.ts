import { QAZA_CALCULATOR_ISSUE_CODES } from "@munib-tracker/shared/utils";

import ar from "./ar.json";
import en from "./en.json";
import ur from "./ur.json";

/**
 * Every issue `validateQazaCalculatorInput` can report is rendered by the Qaza
 * calculator as `qazaCalc.validation.<code>` — a new code without a string would
 * show the raw key under the field. Locale parity is checked by `parity.test.ts`.
 */
describe("Qaza calculator validation messages", () => {
  const catalogs = { en, ar, ur } as const;

  it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])(
    "%s has a message for every validator issue code",
    (locale) => {
      const messages = catalogs[locale].qazaCalc.validation as Record<string, unknown>;
      for (const code of QAZA_CALCULATOR_ISSUE_CODES) {
        expect([code, typeof messages[code]]).toEqual([code, "string"]);
        expect(String(messages[code]).trim()).not.toBe("");
      }
    },
  );

  it("uses plain wording for the new number checks", () => {
    expect(en.qazaCalc.validation.invalidNumber).toBe("Enter a valid number.");
    expect(en.qazaCalc.validation.negativeNumber).toBe("Enter 0 or more.");
  });
});
