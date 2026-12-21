import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatPercent(value: number, total: number): string {
  if (total === 0) return "0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

/**
 * Tally a list into `{ label, value }[]` (descending) for BarList/DonutChart —
 * lets pages chart already-fetched rows without an extra query.
 */
export function countBy<T>(
  items: readonly T[],
  key: (item: T) => string,
): { label: string; value: number }[] {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Compact duration for SLA stats (median first-response / resolution): minutes
 * under an hour, hours under two days, then days. Returns "—" for null/invalid.
 */
export function formatDurationShort(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const hours = seconds / 3600;
  if (hours < 1) return `${Math.round(seconds / 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

/**
 * Absolute timestamp, always in UTC and labelled as such. Pages render on the
 * server, so the machine's local zone would be arbitrary (and unlabelled).
 */
export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) return "—";
  return `${date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  })} UTC`;
}

/**
 * "just now" / "12 min ago" / "5 h ago" / "3 d ago" for the last 30 days, then
 * the absolute date. Pair with a `title={formatDate(…)}` for the exact time.
 */
export function formatRelativeTime(
  value: Date | string | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  const ms = now.getTime() - date.getTime();
  if (!Number.isFinite(ms)) return "—";
  if (ms < 0) return formatDate(date);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} d ago`;
  return formatDate(date);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Intentionally a dependency-free local copy of the tombstone check. The canonical
// implementation lives in `@munib-tracker/db/accountClosure`, but that module pulls
// in node:crypto + drizzle (server-only) — importing it here would drag those into
// the client bundle, since this utils module is shared by client components. Keep
// the regex in sync with accountClosure.ts if the tombstone format ever changes.
const TOMBSTONE_RE = /^deleted_[a-f0-9]{32}_/i;

export function isTombstoneEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return TOMBSTONE_RE.test(email);
}

export function maskEmail(email: string | null | undefined): string {
  if (!email || isTombstoneEmail(email)) return "—";
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * `href` for an untrusted (client-reported) URL: only absolute http(s) links are
 * clickable, anything else (javascript:, data:, relative paths) returns null so
 * callers render plain text instead.
 */
export function safeExternalHref(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
