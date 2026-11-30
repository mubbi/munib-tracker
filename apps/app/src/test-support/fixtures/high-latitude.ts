import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import type { PolarMethodKey } from "@/lib/prayer-times";

/**
 * Tromsø (69.65°N): midnight sun in June (no Fajr / sunrise / Maghrib / Isha —
 * `adhan` returns Invalid Date for them even with the high-latitude rule) and
 * polar night in December (Fajr / Isha twilight, but no sunrise / Maghrib, and
 * no sun to read Asr from).
 */
export const TROMSO: StoredLocation = {
  ...DEFAULT_LOCATION,
  latitude: 69.6496,
  longitude: 18.956,
  label: "Tromsø, Norway",
  city: "Tromsø",
  country: "Norway",
  timeZone: "Europe/Oslo",
  source: "device",
  updatedAt: "2026-06-01T00:00:00.000Z",
  // The plain astronomical result (missing times stay missing) — what the
  // "never substitute a time" suites assert. Estimates: `tromsoWith(method)`.
  polarMethod: "unavailable",
};

/** Tromsø with a polar estimation method (`latitude45` is what a new location defaults to). */
export function tromsoWith(polarMethod: PolarMethodKey): StoredLocation {
  return { ...TROMSO, polarMethod };
}

/** Normal-latitude control with every marker. */
export const MAKKAH_SET: StoredLocation = {
  ...DEFAULT_LOCATION,
  timeZone: "Asia/Riyadh",
  source: "device",
  updatedAt: "2026-06-01T00:00:00.000Z",
};

/** Friday 2026-06-19, 12:00 in Tromsø (midnight sun). */
export const MIDNIGHT_SUN_NOON = new Date("2026-06-19T10:00:00.000Z");
/** Friday 2026-06-19, 20:00 in Tromsø (after Asr; the sun never sets). */
export const MIDNIGHT_SUN_EVENING = new Date("2026-06-19T18:00:00.000Z");
/** 2026-12-15, 12:00 in Tromsø (polar night: twilight only). */
export const POLAR_NIGHT_NOON = new Date("2026-12-15T11:00:00.000Z");
/** 2026-12-15, 20:00 in Tromsø (polar night, after Isha). */
export const POLAR_NIGHT_EVENING = new Date("2026-12-15T19:00:00.000Z");
