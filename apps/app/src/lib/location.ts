import * as Location from "expo-location";
import { Platform } from "react-native";

import {
  ReverseGeocodeCacheRepository,
  type ReverseGeocodePlace,
  reverseGeocodeCacheKey,
} from "@/db/repositories/reverse-geocode-cache-repository";
import { isTV } from "@/lib/platform/is-tv";
import {
  type CalculationMethodKey,
  computePrayerTimes,
  DEFAULT_CALCULATION_METHOD,
  DEFAULT_MADHAB,
  DEFAULT_POLAR_METHOD,
  type HighLatitudeRuleKey,
  type MadhabKey,
  type PolarMethodKey,
  type PrayerAdjustments,
  type PrayerCalcExtras,
} from "@/lib/prayer-times";

/**
 * Location acquisition + reverse geocoding for prayer-time calculation.
 *
 * Coordinates come from `expo-location` (GPS/network). The human-readable place
 * label uses the OS geocoder on native and falls back to BigDataCloud's free,
 * key-less, open reverse-geocode endpoint (also the web path, where the OS
 * geocoder is unavailable).
 */

/**
 * Where the stored coordinates came from:
 * - `default` — the seeded fallback (Makkah), no fix yet.
 * - `device`  — an `expo-location` GPS/network fix.
 * - `manual`  — a city the user picked from search; GPS must not overwrite it.
 */
export type LocationSource = "default" | "device" | "manual";

export interface StoredLocation {
  latitude: number;
  longitude: number;
  /** Display label, e.g. "Sylhet, Bangladesh". */
  label: string;
  city?: string;
  country?: string;
  /**
   * ISO 3166-1 alpha-2 country ("PK"), from the geocoder. Drives the suggested
   * calculation method. Older records lack it until their next geocode (the
   * location store backfills it in the background); the Makkah default has none.
   */
  countryCode?: string;
  method: CalculationMethodKey;
  madhab: MadhabKey;
  /** High-latitude twilight rule override; unset ⇒ latitude-aware default (NF-2.21). */
  highLatitudeRule?: HighLatitudeRuleKey;
  /** Per-prayer manual minute offsets to match the local masjid (NF-2.20). */
  prayerAdjustments?: PrayerAdjustments;
  /**
   * How times are estimated on a midnight-sun / polar-night day; unset ⇒
   * `DEFAULT_POLAR_METHOD` (`docs/proofs/polar-salah-times.md`).
   */
  polarMethod?: PolarMethodKey;
  /** How these coordinates were obtained; drives whether GPS may replace them. */
  source: LocationSource;
  /** ISO timestamp of the last successful device fix, or null if defaulted. */
  updatedAt: string | null;
  /**
   * IANA timezone id (e.g. "Asia/Karachi") for a manually-picked city, so its
   * prayer times display in that city's local clock rather than the device's.
   * Undefined for device/default locations, which use the device timezone.
   */
  timeZone?: string;
}

/** Sensible default until a real fix is available: the Kaaba, Makkah. */
export const DEFAULT_LOCATION: StoredLocation = {
  latitude: 21.4225,
  longitude: 39.8262,
  label: "Makkah, Saudi Arabia",
  city: "Makkah",
  country: "Saudi Arabia",
  method: DEFAULT_CALCULATION_METHOD,
  madhab: DEFAULT_MADHAB,
  source: "default",
  updatedAt: null,
};

/**
 * Bundles the optional calculation refinements stored on a location (high-latitude
 * rule + per-prayer offsets) into the shape the prayer-time helpers accept, so
 * every compute call applies them consistently (NF-2.20, NF-2.21).
 */
export function locationCalcExtras(location: StoredLocation): PrayerCalcExtras {
  return {
    highLatitudeRule: location.highLatitudeRule,
    adjustments: location.prayerAdjustments,
    polarMethod: location.polarMethod ?? DEFAULT_POLAR_METHOD,
  };
}

/**
 * The `adhan` prayer times for a stored location on `day` (a prayer-day anchor),
 * with its method, Asr madhab, high-latitude rule and per-prayer offsets — the
 * one way reminders, the tracker and the guides compute a location's times.
 */
export function computeLocationPrayerTimes(
  location: StoredLocation,
  day: Date,
): ReturnType<typeof computePrayerTimes> {
  return computePrayerTimes(
    { latitude: location.latitude, longitude: location.longitude },
    day,
    location.method,
    location.madhab,
    locationCalcExtras(location),
  );
}

/**
 * A stored location's times as the sky gives them: no polar estimate, so a time
 * that does not occur is an Invalid Date. For what is drawn from the real sun
 * (the hero sky, the day timeline) — never for a time shown as a Salah time.
 */
export function computeLocationAstronomicalTimes(
  location: StoredLocation,
  day: Date,
): ReturnType<typeof computePrayerTimes> {
  return computeLocationPrayerTimes({ ...location, polarMethod: "unavailable" }, day);
}

interface Place {
  city?: string;
  country?: string;
  countryCode?: string;
}

/** "pk" / "PK" → "PK"; anything that isn't two letters → undefined. */
export function normalizeCountryCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : undefined;
}

export type { ReverseGeocodePlace };
export { reverseGeocodeCacheKey };

/** True when two fixes fall in the same reverse-geocode cache bucket. */
export function coordsMatchCache(
  a: { latitude: number; longitude: number },
  latitude: number,
  longitude: number,
): boolean {
  return (
    reverseGeocodeCacheKey(a.latitude, a.longitude) === reverseGeocodeCacheKey(latitude, longitude)
  );
}

function buildLabel(place: Place, latitude: number, longitude: number): string {
  const parts = [place.city, place.country].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`;
}

/** Reverse-geocodes coordinates to a { city, country }, best-effort. */
const reverseGeocodeMemory = new Map<string, ReverseGeocodePlace>();
const reverseGeocodeInflight = new Map<string, Promise<ReverseGeocodePlace>>();

/** @internal Test helper — reset the in-memory reverse-geocode cache. */
export function clearReverseGeocodeMemoryCache(): void {
  reverseGeocodeMemory.clear();
  reverseGeocodeInflight.clear();
}

/** Upper bound for the network reverse-geocode request. */
const REVERSE_GEOCODE_TIMEOUT_MS = 8_000;

async function fetchReverseGeocodeFromNetwork(
  latitude: number,
  longitude: number,
): Promise<ReverseGeocodePlace> {
  // Native OS geocoder first (offline-capable, no network on most devices).
  if (Platform.OS !== "web") {
    try {
      const [result] = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (result) {
        return {
          city: result.city ?? result.subregion ?? result.district ?? undefined,
          country: result.country ?? undefined,
          countryCode: normalizeCountryCode(result.isoCountryCode),
        };
      }
    } catch {
      // Fall through to the network geocoder.
    }
  }

  // BigDataCloud client endpoint — free, no API key, CORS-enabled, open data.
  // Bounded: an unanswered request must not keep "Use my location" spinning
  // after the fix itself arrived (the label falls back to coordinates).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REVERSE_GEOCODE_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`,
      { signal: controller.signal },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        city?: string;
        locality?: string;
        countryName?: string;
        countryCode?: string;
      };
      return {
        city: data.city || data.locality || undefined,
        country: data.countryName || undefined,
        countryCode: normalizeCountryCode(data.countryCode),
      };
    }
  } catch {
    // Ignore — caller falls back to a coordinate label.
  } finally {
    clearTimeout(timer);
  }
  return {};
}

/** Resolves a display label for coordinates via the reverse-geocode cache/API. */
export async function resolvePlaceFromCoordinates(
  latitude: number,
  longitude: number,
): Promise<{ city?: string; country?: string; countryCode?: string; label: string }> {
  const place = await reverseGeocode(latitude, longitude);
  return {
    city: place.city,
    country: place.country,
    countryCode: place.countryCode,
    label: buildLabel(place, latitude, longitude),
  };
}

async function reverseGeocode(latitude: number, longitude: number): Promise<ReverseGeocodePlace> {
  const key = reverseGeocodeCacheKey(latitude, longitude);
  const memHit = reverseGeocodeMemory.get(key);
  if (memHit) return memHit;

  const inflight = reverseGeocodeInflight.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    const cached = await ReverseGeocodeCacheRepository.get(latitude, longitude);
    const cachedUsable = !!cached && !!(cached.city || cached.country);
    if (cachedUsable && cached.countryCode) {
      reverseGeocodeMemory.set(key, cached);
      return cached;
    }

    // Entries cached before country codes were stored are refreshed once; if
    // the geocoder is unreachable the cached name is still used.
    const place = await fetchReverseGeocodeFromNetwork(latitude, longitude);
    if (place.city || place.country) {
      reverseGeocodeMemory.set(key, place);
      await ReverseGeocodeCacheRepository.set(latitude, longitude, place);
      return place;
    }
    if (cachedUsable) {
      reverseGeocodeMemory.set(key, cached);
      return cached;
    }
    return place;
  })();

  reverseGeocodeInflight.set(key, promise);
  try {
    return await promise;
  } finally {
    reverseGeocodeInflight.delete(key);
  }
}

/**
 * How long to wait for a fresh fix before falling back to the last known one.
 * Browsers on desktops resolve position over the network (no GPS) and are often
 * slower than a phone, so web gets a longer window.
 */
const LOCATION_TIMEOUT_MS = Platform.OS === "web" ? 20_000 : 10_000;

/** No fix arrived in time and there was no last known one — expected indoors / offline. */
export class LocationTimeoutError extends Error {
  constructor() {
    super("Location request timed out");
    this.name = "LocationTimeoutError";
  }
}

/**
 * Gets a device fix, but never hangs: if `getCurrentPositionAsync` doesn't
 * resolve within {@link LOCATION_TIMEOUT_MS} (common indoors / with weak GPS),
 * fall back to the last known position so the "loading" state always resolves.
 */
async function getPositionWithTimeout(
  accuracy: Location.Accuracy = Location.Accuracy.Low,
): Promise<Location.LocationObject> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LOCATION_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([Location.getCurrentPositionAsync({ accuracy }), timeout]);
    if (result) return result;
    const last = await Location.getLastKnownPositionAsync();
    if (last) return last;
    throw new LocationTimeoutError();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Browser `GeolocationPositionError` codes for "no fix" (not a bug): 2 unavailable, 3 timeout. */
function isExpectedFixFailure(error: unknown): boolean {
  if (error instanceof LocationTimeoutError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return code === 2 || code === 3;
}

export type LocationResult =
  | { status: "granted"; location: Omit<StoredLocation, "method" | "madhab"> }
  | { status: "denied" }
  /** `timeout`: no fix could be obtained (indoors, desktop without Wi-Fi location, offline). */
  | { status: "error"; reason?: "timeout" };

/**
 * Reads the current foreground location permission without prompting.
 * Use this for silent background refreshes; reserve
 * `requestForegroundPermissionsAsync` for explicit user actions.
 */
export async function getLocationPermissionGranted(): Promise<boolean> {
  // TV has no usable GPS — never treat device location as available.
  if (isTV()) return false;
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    return status === "granted";
  } catch {
    return false;
  }
}

/**
 * Requests foreground permission, gets a fix, and resolves a place label.
 * Never throws — returns a discriminated result the store can act on.
 *
 * When `existing` coordinates match the new fix, reuses the stored city/country
 * so tab switches and background refreshes do not re-hit the reverse-geocode API.
 *
 * Call only from explicit user actions (onboarding allow, "use current location").
 * Background refresh should gate on {@link getLocationPermissionGranted} first.
 */
export async function getDeviceLocation(
  existing?: Pick<StoredLocation, "latitude" | "longitude" | "city" | "country" | "countryCode">,
): Promise<LocationResult> {
  // Apple TV / Android TV: force the manual city-search path (no GPS).
  if (isTV()) return { status: "denied" };
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") return { status: "denied" };

    const position = await getPositionWithTimeout();
    const { latitude, longitude } = position.coords;
    // Same spot as last time: reuse the stored place (a record without a
    // country code is re-geocoded once so the method suggestion can work).
    const place: Place =
      existing &&
      coordsMatchCache(existing, latitude, longitude) &&
      (existing.city || existing.country) &&
      existing.countryCode
        ? { city: existing.city, country: existing.country, countryCode: existing.countryCode }
        : await reverseGeocode(latitude, longitude);

    return {
      status: "granted",
      location: {
        latitude,
        longitude,
        city: place.city,
        country: place.country,
        countryCode: place.countryCode,
        label: buildLabel(place, latitude, longitude),
        source: "device",
        updatedAt: new Date().toISOString(),
        // A device fix uses the device clock — clear any timezone carried over
        // from a previously-selected manual city.
        timeZone: undefined,
      },
    };
  } catch (error) {
    // Not getting a fix is an expected outcome, not a bug — callers keep the
    // stored location. Only unexpected failures are worth a dev warning.
    if (isExpectedFixFailure(error)) return { status: "error", reason: "timeout" };
    if (__DEV__) console.warn("[location] device location failed:", error);
    return { status: "error" };
  }
}

export type CurrentCoordinatesResult =
  | { status: "ok"; latitude: number; longitude: number }
  | { status: "denied" }
  /** No fix in time (indoors, desktop without Wi-Fi location) or TV (no GPS). */
  | { status: "unavailable" };

/**
 * A one-off fix of where the device is right now, for "near me" lookups (the
 * masjid finder). Unlike {@link getDeviceLocation} it is never stored, never
 * reverse-geocoded, and never replaces the saved Salah-times location (which
 * may be a city picked by hand). Prompts for permission only when `prompt` is
 * true (a user tap); otherwise it only reads the current permission.
 */
export async function getCurrentCoordinates(prompt: boolean): Promise<CurrentCoordinatesResult> {
  if (isTV()) return { status: "unavailable" };
  try {
    const permission = prompt
      ? await Location.requestForegroundPermissionsAsync()
      : await Location.getForegroundPermissionsAsync();
    if (permission.status !== "granted") return { status: "denied" };
    // Balanced (~100 m) — Low can be kilometres off, too coarse to rank nearby masjids.
    const position = await getPositionWithTimeout(Location.Accuracy.Balanced);
    return {
      status: "ok",
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
  } catch (error) {
    if (__DEV__ && !isExpectedFixFailure(error)) {
      console.warn("[location] current position failed:", error);
    }
    return { status: "unavailable" };
  }
}

/** One place returned from a forward-geocode search, ready to select and store. */
export interface LocationSearchResult {
  /** Stable id from the geocoder, used as a list key. */
  id: string;
  /** Primary place name, e.g. "Karachi". */
  name: string;
  /** Region/state for disambiguation, e.g. "Sindh" (omitted if same as name). */
  admin?: string;
  country?: string;
  /** ISO 3166-1 alpha-2 code, e.g. "PK". */
  countryCode?: string;
  latitude: number;
  longitude: number;
  /** Compact display label persisted as the location, e.g. "Karachi, Pakistan". */
  label: string;
  /** IANA timezone id from the geocoder, so times render in the city's clock. */
  timeZone?: string;
}

/** Shape of a result row from the Open-Meteo geocoding endpoint. */
interface OpenMeteoPlace {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  country_code?: string;
  admin1?: string;
  admin2?: string;
  /** IANA timezone id, e.g. "Asia/Karachi" (Open-Meteo returns this per result). */
  timezone?: string;
}

function toSearchResult(place: OpenMeteoPlace): LocationSearchResult {
  // Prefer the state/province for disambiguation, but skip it when it just
  // repeats the city name (common for city-states / capital districts).
  const admin =
    place.admin1 && place.admin1 !== place.name
      ? place.admin1
      : place.admin2 && place.admin2 !== place.name
        ? place.admin2
        : undefined;
  return {
    id: String(place.id),
    name: place.name,
    admin,
    country: place.country,
    countryCode: normalizeCountryCode(place.country_code),
    latitude: place.latitude,
    longitude: place.longitude,
    label: [place.name, place.country].filter(Boolean).join(", "),
    timeZone: place.timezone,
  };
}

/**
 * Forward-geocodes a free-text query to a list of cities via the Open-Meteo
 * geocoding API — free, key-less, CORS-enabled, GeoNames-derived open data, so
 * it works identically on iOS/Android/Web with no native dependency.
 *
 * Never throws: returns `[]` for short queries, aborts, or any network/parse
 * error, so callers can treat "no results" and "failed" the same way.
 */
export async function searchLocations(
  query: string,
  language = "en",
  signal?: AbortSignal,
): Promise<LocationSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  try {
    const url =
      "https://geocoding-api.open-meteo.com/v1/search" +
      `?name=${encodeURIComponent(q)}&count=10&language=${encodeURIComponent(language)}&format=json`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: OpenMeteoPlace[] };
    return (data.results ?? []).map(toSearchResult);
  } catch {
    // Network failure, JSON parse error, or an aborted request — all "no results".
    return [];
  }
}
