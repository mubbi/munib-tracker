import type { PrayerStatus } from "@munib-tracker/shared/types";

import type { StoredLocation } from "@/lib/location";

import { resolveMarkableObligatoryPrayer } from "./resolve-markable-prayer";

/**
 * The real `nextPrayer` only reports a running slot inside `PRAYER_SLOT_ORDER`.
 * These pin the resolver's guards for an index outside it and for a slot that
 * is not a fard (e.g. a marker added to the order later): never mark anything.
 */
const mockCurrentIndex = { value: 0 };
jest.mock("@/lib/prayer-times", () => {
  const actual = jest.requireActual("@/lib/prayer-times");
  return {
    ...actual,
    PRAYER_SLOT_ORDER: [...actual.PRAYER_SLOT_ORDER, "midnight"],
    nextPrayer: () => ({ currentIndex: mockCurrentIndex.value }),
  };
});

const MAKKAH: StoredLocation = {
  latitude: 21.4225,
  longitude: 39.8262,
  label: "Makkah",
  source: "manual",
  method: "MuslimWorldLeague",
  madhab: "shafi",
  timeZone: "Asia/Riyadh",
};
const NOW = new Date(Date.UTC(2025, 5, 15, 12));
const PENDING: Record<string, PrayerStatus> = {};

describe("resolveMarkableObligatoryPrayer guards", () => {
  it.each([
    ["before the first slot", -1],
    ["past the last slot", 7],
    ["on a non-fard slot", 6],
  ])("marks nothing for a running index %s", (_label, index) => {
    mockCurrentIndex.value = index;
    expect(resolveMarkableObligatoryPrayer(MAKKAH, NOW, PENDING)).toBeNull();
  });

  it("still marks the running fard slot", () => {
    mockCurrentIndex.value = 2;
    expect(resolveMarkableObligatoryPrayer(MAKKAH, NOW, PENDING)).toBe("dhuhr");
  });
});
