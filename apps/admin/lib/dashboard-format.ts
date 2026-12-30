import type { DatePreset } from "./filter-options";
import { formatNumber } from "./utils";

const PRESET_LABEL: Record<Exclude<DatePreset, "custom">, string> = {
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  "365d": "in the last 365 days",
};

function shortDate(value: Date): string {
  return value.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Secondary line for the dashboard's all-time "Total users" card: how many
 * joined in the selected period ("+N in the last 30 days"), or in the last 30
 * days when no period is selected.
 */
export function totalUsersHint(input: {
  periodSignups?: number;
  signups30d: number;
  preset?: DatePreset;
  from?: Date;
  to?: Date;
}): string {
  if (input.periodSignups === undefined) {
    return `+${formatNumber(input.signups30d)} in the last 30 days`;
  }
  const count = `+${formatNumber(input.periodSignups)}`;
  if (input.preset && input.preset !== "custom") return `${count} ${PRESET_LABEL[input.preset]}`;
  if (input.from && input.to)
    return `${count} from ${shortDate(input.from)} to ${shortDate(input.to)}`;
  if (input.from) return `${count} since ${shortDate(input.from)}`;
  if (input.to) return `${count} until ${shortDate(input.to)}`;
  return `${count} in the selected period`;
}

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  apple: "Apple",
  facebook: "Facebook",
};

/** Sign-in provider for chart labels ("google" → "Google"). */
export function providerLabel(provider: string | null | undefined): string {
  if (!provider) return "Unknown";
  return PROVIDER_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);
}

const PLATFORM_LABELS: Record<string, string> = {
  ios: "iOS",
  android: "Android",
  web: "Web",
  tvos: "Apple TV",
  "android-tv": "Android TV",
  "fire-tv": "Fire TV",
};

/** Push-token client platform for chart labels ("ios" → "iOS"). */
export function platformLabel(platform: string | null | undefined): string {
  if (!platform || platform === "unknown") return "Unknown";
  return PLATFORM_LABELS[platform] ?? platform;
}

let languageNames: Intl.DisplayNames | null | undefined;

/** App language for chart labels ("ar" → "Arabic (ar)"); unknown tags stay as-is. */
export function localeLabel(locale: string | null | undefined): string {
  if (!locale || locale === "unknown") return "Unknown";
  if (languageNames === undefined) {
    try {
      languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
    } catch {
      languageNames = null;
    }
  }
  try {
    const name = languageNames?.of(locale);
    return name && name.toLowerCase() !== locale.toLowerCase() ? `${name} (${locale})` : locale;
  } catch {
    return locale;
  }
}
