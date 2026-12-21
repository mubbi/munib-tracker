/**
 * Pure helpers for the Engagement & churn module (`/engagement`): which synced
 * entities make up each product feature, sign-up cohort retention maths, and
 * account-closure reason labels. No DB imports — queries live in
 * `lib/queries/engagement.ts`.
 */

export type FeatureGroup = {
  key: string;
  label: string;
  /** `sync_records.entity` values that count as using this feature. */
  entities: readonly string[];
};

/**
 * Product features by the sync entities they write. Settings-only entities
 * (`preferences`, `*_prefs`, `location`, `tours_seen`, `data_reset`,
 * `vault_keyring`) are left out: holding one says nothing about using a feature.
 */
export const FEATURE_GROUPS: readonly FeatureGroup[] = [
  { key: "salah", label: "Salah log", entities: ["prayer_logs", "home_masjid_times"] },
  {
    key: "qaza",
    label: "Qaza plan",
    entities: [
      "qaza_entries",
      "qaza_ops",
      "qaza_schedule",
      "qaza_daily_progress",
      "qaza_daily_plans",
    ],
  },
  {
    key: "zikr",
    label: "Zikr & tasbeeh",
    entities: ["zikr_progress", "custom_tasbeeh", "custom_adhkar", "zikr_lists"],
  },
  {
    key: "quran",
    label: "Qur'an reading",
    entities: [
      "quran_bookmarks",
      "quran_last_read",
      "quran_reading_log",
      "quran_reading_progress",
      "quran_notes",
      "khatm",
    ],
  },
  {
    key: "quran_practice",
    label: "Qur'an practice & hifz",
    entities: ["hifz", "quran_practice_sessions", "quran_memorization", "tajweed_coaching"],
  },
  { key: "fasting", label: "Fasting", entities: ["fasting", "voluntary_fasting", "dhul_hijjah"] },
  {
    key: "favorites",
    label: "Favourites & bookmarks",
    entities: [
      "favorites",
      "dua_favorites",
      "durood_favorites",
      "name_favorites",
      "hadith_bookmarks",
    ],
  },
  {
    key: "learning",
    label: "Guides & learning",
    entities: [
      "salah_guide_progress",
      "battles_progress",
      "quran_guide_progress",
      "taharah_progress",
      "prophets_progress",
      "aqeedah_progress",
      "last_day_progress",
      "learn_dua_progress",
    ],
  },
  {
    key: "habits",
    label: "Habits & checklists",
    entities: [
      "sunnah_habits",
      "friday_checklist",
      "hajj_checklist",
      "umrah_checklist",
      "umrah_sessions",
      "jannah_intentions",
      "jahannam_intentions",
    ],
  },
  {
    key: "giving",
    label: "Zakat & charity",
    entities: ["zakat_calculator", "fidyah_calculator", "sadaqah_goals"],
  },
  { key: "coach", label: "Coach", entities: ["coach_history"] },
  {
    key: "vault",
    label: "Private vault (encrypted)",
    entities: [
      "vault_muhasabah",
      "vault_debts",
      "vault_wasiyyah",
      "vault_relatives",
      "vault_excused",
      "vault_khushu",
      "vault_fastingdebt",
    ],
  },
];

export type FeatureAdoptionRow = { key: string; users: unknown; active30d: unknown };

export type FeatureAdoption = {
  key: string;
  label: string;
  users: number;
  active30d: number;
  /** Share of syncing people (0–1), or null when nobody syncs yet. */
  share: number | null;
};

/** Every feature group in display order (most used first), zero-filled. */
export function buildFeatureAdoption(
  rows: readonly FeatureAdoptionRow[],
  syncingPeople: number,
): FeatureAdoption[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return FEATURE_GROUPS.map((group) => {
    const row = byKey.get(group.key);
    const users = Number(row?.users ?? 0);
    return {
      key: group.key,
      label: group.label,
      users,
      active30d: Number(row?.active30d ?? 0),
      share: syncingPeople > 0 ? users / syncingPeople : null,
    };
  }).sort((a, b) => b.users - a.users || a.label.localeCompare(b.label));
}

/** Return windows (days after sign-up) shown in the cohort table. */
export const RETENTION_WINDOWS = [1, 7, 30] as const;
export type RetentionWindow = (typeof RETENTION_WINDOWS)[number];

export type CohortRow = {
  week: string;
  size: unknown;
  d1: unknown;
  d7: unknown;
  d30: unknown;
};

export type Cohort = {
  /** ISO Monday (UTC) the cohort week starts on. */
  week: string;
  size: number;
  /** Share still seen N days after sign-up; null while the window hasn't fully elapsed. */
  rates: Record<RetentionWindow, number | null>;
};

const DAY_MS = 86_400_000;

/**
 * Cohort rates. A window counts only once *every* member of the week could
 * have reached it (week start + 7 days + N days ≤ now) — otherwise the newest
 * sign-ups would drag the rate down and read as churn.
 */
export function buildCohorts(rows: readonly CohortRow[], now: Date): Cohort[] {
  return rows
    .map((row) => {
      const size = Number(row.size ?? 0);
      const weekStart = Date.parse(`${row.week}T00:00:00Z`);
      const counts: Record<RetentionWindow, number> = {
        1: Number(row.d1 ?? 0),
        7: Number(row.d7 ?? 0),
        30: Number(row.d30 ?? 0),
      };
      const rates = Object.fromEntries(
        RETENTION_WINDOWS.map((days) => {
          const mature = weekStart + (7 + days) * DAY_MS <= now.getTime();
          return [days, mature && size > 0 ? counts[days] / size : null];
        }),
      ) as Record<RetentionWindow, number | null>;
      return { week: row.week, size, rates };
    })
    .sort((a, b) => a.week.localeCompare(b.week));
}

/** Monday 00:00 UTC of the week `weeksBack` weeks before `now`'s week. */
export function cohortStart(now: Date, weeksBack: number): Date {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sinceMonday = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - sinceMonday - weeksBack * 7);
  return start;
}

/** "42.5%" / "—" for a 0–1 rate. */
export function formatRate(rate: number | null): string {
  return rate == null ? "—" : `${(rate * 100).toFixed(1)}%`;
}

/** Account-closure reason codes (mirrors the API's `AccountClosureReason`). */
export const CLOSURE_REASON_LABELS: Record<string, string> = {
  privacy_concerns: "Privacy concerns",
  missing_features: "Missing features",
  too_complicated: "Too complicated",
  switching_app: "Switching to another app",
  not_using: "Not using it",
  technical_issues: "Technical issues",
  other: "Other",
};

export function closureReasonLabel(reason: string): string {
  return CLOSURE_REASON_LABELS[reason] ?? reason.replace(/_/g, " ");
}
