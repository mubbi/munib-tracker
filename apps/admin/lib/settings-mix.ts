import { localeLabel } from "./dashboard-format";

/**
 * App settings (module 19): which settings signed-in people choose, from the
 * synced settings blobs. Pure spec + helpers — SQL lives in
 * `lib/queries/settings-mix.ts`.
 *
 * Privacy: only categorical setting codes are read (never coordinates, place
 * labels, city names, display names or other free text), and any value held by
 * fewer than {@link MIN_BUCKET_PEOPLE} people is folded into one "Other" bucket.
 *
 * Shapes (apps/app/src/sync): `preferences` stores the prefs object at the root
 * of `data`; every blob entity stores `{ value }` (`location.value` is the
 * StoredLocation, coarsened to ~1 km before push — D46).
 */

export const MIN_BUCKET_PEOPLE = 10;
/** Most bars per setting before the rest joins "Other". */
export const MAX_BARS = 8;
export const OTHER_BUCKET_LABEL = `Other (fewer than ${MIN_BUCKET_PEOPLE} each)`;
export const MORE_BUCKET_LABEL = "Other values";
/** SQL marker for an explicit JSON `null` (distinct from "never set"). */
export const JSON_NULL_MARKER = "<null>";
/** SQL marker for a customised object / array (see the `customised` kinds). */
export const CUSTOMISED = "customised";
export const DEFAULT = "default";

export const SETTINGS_ENTITIES = [
  "preferences",
  "location",
  "quran_prefs",
  "hadith_prefs",
  "tours_seen",
] as const;
export type SettingsEntity = (typeof SETTINGS_ENTITIES)[number];

/**
 * - `value`: one scalar per person (string / number / boolean; JSON null → {@link JSON_NULL_MARKER}).
 * - `elements`: each string in an array counts once per person (top-N lists).
 * - `customised`: non-empty array / object → "customised", else "default".
 * - `nonZeroOffsets`: an object of numbers with any non-zero value → "customised".
 */
export type SettingKind = "value" | "elements" | "customised" | "nonZeroOffsets";

export type SettingGroup = "language" | "appearance" | "prayer" | "quran" | "hadith" | "tours";

export type SettingField = {
  key: string;
  title: string;
  description?: string;
  group: SettingGroup;
  entity: SettingsEntity;
  /** JSON path inside the parsed `data` (`preferences` = root; blobs start at `value`). */
  path: readonly string[];
  kind: SettingKind;
  /** Readable label for a stored code (never called for the "Not set" bucket). */
  label?: (code: string) => string;
  /** Label for people with the entity but no value at `path`. */
  notSetLabel?: string;
};

export const SETTING_GROUP_TITLES: Record<SettingGroup, { title: string; description: string }> = {
  language: { title: "Language", description: "App and translation language." },
  appearance: { title: "Appearance & home", description: "Theme, clock, calendar and home." },
  prayer: {
    title: "Prayer times & fiqh",
    description: "From the synced location settings and preferences (never the place itself).",
  },
  quran: { title: "Qur'an reader", description: "From the synced Qur'an reader settings." },
  hadith: { title: "Hadith reader", description: "From the synced hadith reader settings." },
  tours: { title: "Feature tours", description: "Tours each person has completed." },
};

/** "MiddleOfTheNight" / "madani-15" / "show_all" → "Middle of the night" / "Madani 15" / "Show all". */
export function humanizeCode(code: string): string {
  const words = code
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}

const CALC_METHOD_LABELS: Record<string, string> = {
  MuslimWorldLeague: "Muslim World League",
  Egyptian: "Egyptian General Authority",
  Karachi: "Karachi (University of Islamic Sciences)",
  UmmAlQura: "Umm al-Qura (Makkah)",
  Dubai: "Dubai",
  MoonsightingCommittee: "Moonsighting Committee",
  NorthAmerica: "ISNA (North America)",
  Kuwait: "Kuwait",
  Qatar: "Qatar",
  Singapore: "Singapore",
  Tehran: "Tehran",
  Turkey: "Diyanet (Turkey)",
  Other: "Custom angles",
};

const ASR_MADHAB_LABELS: Record<string, string> = {
  shafi: "Standard Asr (Shafi'i, Maliki, Hanbali)",
  hanafi: "Hanafi Asr (later)",
};

const FIQH_SCHOOL_LABELS: Record<string, string> = {
  hanafi: "Hanafi",
  shafii: "Shafi'i",
  maliki: "Maliki",
  hanbali: "Hanbali",
  [JSON_NULL_MARKER]: "All views side by side",
};

const BOOLEAN_LABELS: Record<string, string> = { true: "On", false: "Off" };

const HIGH_LATITUDE_LABELS: Record<string, string> = {
  recommended: "Automatic (by latitude)",
  MiddleOfTheNight: "Middle of the night",
  SeventhOfTheNight: "Seventh of the night",
  TwilightAngle: "Twilight angle",
};

const CUSTOMISED_LABELS: Record<string, string> = {
  [CUSTOMISED]: "Customised",
  [DEFAULT]: "Default",
};

function mapped(labels: Record<string, string>): (code: string) => string {
  return (code) => labels[code] ?? humanizeCode(code);
}

let regionNames: Intl.DisplayNames | null | undefined;

/** "PK" → "Pakistan (PK)"; anything but a 2-letter code is shown as-is. */
export function countryLabel(code: string): string {
  if (!/^[A-Za-z]{2}$/.test(code)) return code;
  const upper = code.toUpperCase();
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    } catch {
      regionNames = null;
    }
  }
  try {
    const name = regionNames?.of(upper);
    return name && name !== upper ? `${name} (${upper})` : upper;
  } catch {
    return upper;
  }
}

const bool = mapped(BOOLEAN_LABELS);
const customised = mapped(CUSTOMISED_LABELS);

/** Every distribution on the page, in display order within its group. */
export const SETTING_FIELDS: readonly SettingField[] = [
  // Language
  {
    key: "locale",
    title: "App language",
    group: "language",
    entity: "preferences",
    path: ["locale"],
    kind: "value",
    label: localeLabel,
  },
  {
    key: "translationLocale",
    title: "Translation language",
    group: "language",
    entity: "preferences",
    path: ["translationLocale"],
    kind: "value",
    label: localeLabel,
  },
  // Appearance & home
  {
    key: "colorMode",
    title: "Colour mode",
    group: "appearance",
    entity: "preferences",
    path: ["colorMode"],
    kind: "value",
    notSetLabel: "System (default)",
  },
  {
    key: "accentColorId",
    title: "Accent colour",
    group: "appearance",
    entity: "preferences",
    path: ["accentColorId"],
    kind: "value",
    notSetLabel: "Default",
  },
  {
    key: "timeFormat",
    title: "Clock format",
    group: "appearance",
    entity: "preferences",
    path: ["timeFormat"],
    kind: "value",
  },
  {
    key: "defaultCalendar",
    title: "Default calendar",
    group: "appearance",
    entity: "preferences",
    path: ["defaultCalendar"],
    kind: "value",
  },
  {
    key: "hiddenHomeModules",
    title: "Hidden home modules",
    description: "People hiding each home module.",
    group: "appearance",
    entity: "preferences",
    path: ["hiddenHomeModules"],
    kind: "elements",
  },
  {
    key: "quickActionOrder",
    title: "Home quick actions",
    group: "appearance",
    entity: "preferences",
    path: ["quickActionOrder"],
    kind: "customised",
    label: customised,
  },
  // Prayer times & fiqh
  {
    key: "method",
    title: "Calculation method",
    group: "prayer",
    entity: "location",
    path: ["value", "method"],
    kind: "value",
    label: mapped(CALC_METHOD_LABELS),
  },
  {
    key: "asrMadhab",
    title: "Asr time",
    group: "prayer",
    entity: "location",
    path: ["value", "madhab"],
    kind: "value",
    label: mapped(ASR_MADHAB_LABELS),
  },
  {
    key: "highLatitudeRule",
    title: "High-latitude rule",
    group: "prayer",
    entity: "location",
    path: ["value", "highLatitudeRule"],
    kind: "value",
    label: mapped(HIGH_LATITUDE_LABELS),
    notSetLabel: "Automatic (by latitude)",
  },
  {
    key: "prayerAdjustments",
    title: "Manual minute adjustments",
    description: "Per-prayer offsets to match a local masjid.",
    group: "prayer",
    entity: "location",
    path: ["value", "prayerAdjustments"],
    kind: "nonZeroOffsets",
    label: customised,
  },
  {
    key: "countryCode",
    title: "Country",
    description: "Country of the prayer-times location (country only).",
    group: "prayer",
    entity: "location",
    path: ["value", "countryCode"],
    kind: "value",
    label: countryLabel,
  },
  {
    key: "madhhab",
    title: "Fiqh school",
    group: "prayer",
    entity: "preferences",
    path: ["madhhab"],
    kind: "value",
    label: mapped(FIQH_SCHOOL_LABELS),
    notSetLabel: "Never asked",
  },
  {
    key: "adhanStyleId",
    title: "Adhan style",
    group: "prayer",
    entity: "preferences",
    path: ["adhanStyleId"],
    kind: "value",
    notSetLabel: "Default",
  },
  {
    key: "autoQazaMissed",
    title: "Auto-qaza for missed Salah",
    group: "prayer",
    entity: "preferences",
    path: ["autoQazaMissed"],
    kind: "value",
    label: bool,
    notSetLabel: "Off (default)",
  },
  // Qur'an reader
  {
    key: "readerLayout",
    title: "Reader layout",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "readerLayout"],
    kind: "value",
  },
  {
    key: "arabicScript",
    title: "Arabic script",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "arabicScript"],
    kind: "value",
  },
  {
    key: "mushafLayout",
    title: "Mushaf print",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "mushafLayout"],
    kind: "value",
  },
  {
    key: "preferredReciterDir",
    title: "Reciter",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "preferredReciterDir"],
    kind: "value",
  },
  {
    key: "preferredTranslationIds",
    title: "Translations",
    description: "People with each translation selected.",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "preferredTranslationIds"],
    kind: "elements",
  },
  {
    key: "preferredTafsirId",
    title: "Tafsir",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "preferredTafsirId"],
    kind: "value",
    notSetLabel: "None selected",
  },
  {
    key: "translationAudio",
    title: "Translation audio",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "translationAudio"],
    kind: "value",
  },
  {
    key: "showTajweed",
    title: "Tajweed colours",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "showTajweed"],
    kind: "value",
    label: bool,
  },
  {
    key: "showWordByWord",
    title: "Word by word",
    group: "quran",
    entity: "quran_prefs",
    path: ["value", "showWordByWord"],
    kind: "value",
    label: bool,
  },
  // Hadith reader
  {
    key: "showArabic",
    title: "Arabic text",
    group: "hadith",
    entity: "hadith_prefs",
    path: ["value", "showArabic"],
    kind: "value",
    label: bool,
  },
  {
    key: "showNarrator",
    title: "Narrator",
    group: "hadith",
    entity: "hadith_prefs",
    path: ["value", "showNarrator"],
    kind: "value",
    label: bool,
  },
  {
    key: "showGrade",
    title: "Grade",
    group: "hadith",
    entity: "hadith_prefs",
    path: ["value", "showGrade"],
    kind: "value",
    label: bool,
  },
  {
    key: "showIsnad",
    title: "Isnad chain",
    group: "hadith",
    entity: "hadith_prefs",
    path: ["value", "showIsnad"],
    kind: "value",
    label: bool,
  },
  {
    key: "showSharh",
    title: "Sharh",
    group: "hadith",
    entity: "hadith_prefs",
    path: ["value", "showSharh"],
    kind: "value",
    label: bool,
  },
  // Tours
  {
    key: "toursSeen",
    title: "Tours completed",
    description: "People who finished each feature tour.",
    group: "tours",
    entity: "tours_seen",
    path: ["value"],
    kind: "elements",
  },
];

export type DistributionRow = { value: string | null; people: number };
export type DistributionBar = { label: string; value: number; folded?: boolean };

/**
 * Bars for one setting: most-held first, values held by fewer than `minPeople`
 * people folded into one "Other" bar (privacy), at most `maxBars` named values
 * (the rest join "Other" too), and "Not set" kept separate (it identifies
 * nobody). Empty when nobody holds the setting.
 */
export function foldDistribution(
  field: Pick<SettingField, "label" | "notSetLabel">,
  rows: readonly DistributionRow[],
  minPeople: number = MIN_BUCKET_PEOPLE,
  maxBars: number = MAX_BARS,
): DistributionBar[] {
  const label = field.label ?? humanizeCode;
  const visible: DistributionBar[] = [];
  let other = 0;
  let notSet = 0;
  for (const row of rows) {
    if (row.people <= 0) continue;
    if (row.value == null || row.value === "") {
      notSet += row.people;
    } else if (row.people < minPeople) {
      other += row.people;
    } else {
      visible.push({ label: label(row.value), value: row.people });
    }
  }
  visible.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const overflow = visible.splice(maxBars);
  const overflowPeople = overflow.reduce((sum, bar) => sum + bar.value, 0);
  if (other > 0 || overflowPeople > 0) {
    visible.push({
      // Only small buckets → the privacy wording; any overflow → a neutral label.
      label: overflowPeople > 0 ? MORE_BUCKET_LABEL : OTHER_BUCKET_LABEL,
      value: other + overflowPeople,
      folded: true,
    });
  }
  if (notSet > 0) visible.push({ label: field.notSetLabel ?? "Not set", value: notSet });
  return visible;
}

/** Fields grouped for the page, keeping {@link SETTING_FIELDS} order. */
export function fieldsByGroup(
  fields: readonly SettingField[] = SETTING_FIELDS,
): { group: SettingGroup; fields: SettingField[] }[] {
  const order = Object.keys(SETTING_GROUP_TITLES) as SettingGroup[];
  return order
    .map((group) => ({ group, fields: fields.filter((f) => f.group === group) }))
    .filter((g) => g.fields.length > 0);
}

/** JSON path segments are inlined into SQL — only plain identifiers are allowed. */
export function assertSafePath(path: readonly string[]): void {
  if (path.length === 0 || path.some((p) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(p))) {
    throw new Error(`Unsafe settings path: ${path.join(".")}`);
  }
}
