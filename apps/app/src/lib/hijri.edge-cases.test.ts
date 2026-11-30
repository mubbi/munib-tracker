import type { AppLocale } from "@munib-tracker/shared/types";
import {
  formatHijriDate,
  formatHijriDateCompact,
  hijriMonthLabel,
  hijriMonthName,
  hijriToGregorian,
  setHijriObserver,
} from "@/lib/hijri";
import * as sighting from "@/lib/hijri-sighting";

// 1 Ramadan 1444 AH = 23 March 2023 (Umm al-Qura).
const RAMADAN_1_1444 = new Date(2023, 2, 23);

describe("Hijri labels for locales without their own tables", () => {
  it("falls back to English month names and the AH suffix", () => {
    expect(hijriMonthName(9, "hi")).toBe("Ramadan");
    expect(hijriMonthLabel(1448, 9, "hi")).toBe("Ramadan 1448 AH");
    expect(formatHijriDate(RAMADAN_1_1444, "hi")).toBe("Ramadan 1, 1444 AH");
  });

  it("formats a month-first non-English locale with its own suffix", () => {
    expect(formatHijriDate(RAMADAN_1_1444, "tr")).toBe(`${hijriMonthName(9, "tr")} 1, 1444 H`);
  });
});

describe("formatHijriDateCompact", () => {
  it("abbreviates the English month to three letters", () => {
    expect(formatHijriDateCompact(RAMADAN_1_1444, "en")).toBe("Ram 1");
  });

  it("puts the day first with the full month name for day-first locales", () => {
    expect(formatHijriDateCompact(RAMADAN_1_1444, "ar")).toBe("1 رمضان");
  });

  it.each(["tr", "id"] as AppLocale[])("abbreviates the month for %s", (locale) => {
    const short = hijriMonthName(9, locale)
      .split(/[\s'-]+/)[0]
      .slice(0, 3);
    expect(formatHijriDateCompact(RAMADAN_1_1444, locale)).toBe(`${short} 1`);
  });
});

describe("hijriToGregorian when crescent math throws", () => {
  afterEach(() => {
    setHijriObserver(null);
    jest.restoreAllMocks();
  });

  it("falls back to the Umm al-Qura table", () => {
    const ummAlQura = hijriToGregorian(1444, 9, 1);
    setHijriObserver({ latitude: 24.86, longitude: 67.01 });
    const spy = jest.spyOn(sighting, "sightingJDNFromHijri").mockImplementation(() => {
      throw new Error("ephemeris failure");
    });
    expect(hijriToGregorian(1444, 9, 1)).toEqual(ummAlQura);
    expect(spy).toHaveBeenCalled();
  });
});
