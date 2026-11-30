/** Longest IANA zone name accepted (column is varchar(64); real names are < 40). */
export const MAX_TIME_ZONE_LENGTH = 64;

/** IANA zone name charset: `Area/Location_Name`, `Etc/GMT+5`, `UTC`. */
const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]*$/;

/**
 * A device-reported IANA time zone (case fixed via the runtime's ICU data,
 * e.g. `asia/karachi` → `Asia/Karachi`; modern names kept as sent), or `null`
 * for anything that isn't a zone this runtime knows. Never throws: a bad value must not fail the push
 * token registration it rides on.
 */
export function normalizeIanaTimeZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TIME_ZONE_LENGTH || !TIME_ZONE_PATTERN.test(trimmed)) {
    return null;
  }
  try {
    // Throws RangeError for a zone the runtime doesn't know.
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions()
      .timeZone;
    // ICU resolves modern names to legacy aliases (Asia/Kolkata → Asia/Calcutta,
    // Europe/Kyiv → Europe/Kiev). Keep the device's name and only take ICU's
    // spelling when it is the same name in another case (asia/karachi).
    return typeof resolved === "string" && resolved.toLowerCase() === trimmed.toLowerCase()
      ? resolved
      : trimmed;
  } catch {
    return null;
  }
}
