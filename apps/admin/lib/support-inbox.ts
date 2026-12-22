/**
 * Pure display / navigation helpers for the support inbox modules
 * (content reports, contact messages, feedback, OSS failures). No DB or
 * server-only imports, so pages and tests share them.
 */

export type StatusTab = { id: string; label: string; href: string; count?: number };

/**
 * `basePath?…` from `params`, dropping empty values and `page` (a new filter
 * starts on page 1).
 */
export function hrefWithParams(basePath: string, params: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" || value == null) continue;
    const trimmed = value.trim();
    if (trimmed) search.set(key, trimmed);
  }
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * Status tabs that keep the page's other filters (`keep`) and swap only the
 * `status` param. A tab with id `""` clears the status filter.
 */
export function statusTabs(
  basePath: string,
  tabs: { id: string; label: string; count?: number }[],
  keep: Record<string, string | undefined>,
): StatusTab[] {
  return tabs.map((tab) => ({
    ...tab,
    href: hrefWithParams(basePath, { ...keep, status: tab.id || undefined }),
  }));
}

/** Sum the `count` of the given statuses in a `{ status, count }[]` breakdown. */
export function sumStatusCounts(
  rows: readonly { status: string; count: number | string }[],
  statuses?: readonly string[],
): number {
  return rows
    .filter((row) => !statuses || statuses.includes(row.status))
    .reduce((sum, row) => sum + Number(row.count), 0);
}

export type ReportContentView = {
  kind: string | null;
  contentId: string | null;
  parentId: string | null;
  route: string | null;
  locale: string | null;
  snapshot: {
    title: string | null;
    arabic: string | null;
    transliteration: string | null;
    translation: string | null;
    reference: string | null;
  };
};

function text(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Readable view of a content report's `content` jsonb (client-supplied, so every
 * field is optional and type-checked here rather than trusted).
 */
export function parseReportContent(content: unknown): ReportContentView {
  const root = record(content);
  const snapshot = record(root.snapshot);
  return {
    kind: text(root.kind),
    contentId: text(root.contentId),
    parentId: text(root.parentId),
    route: text(root.route),
    locale: text(root.locale),
    snapshot: {
      title: text(snapshot.title),
      arabic: text(snapshot.arabic),
      transliteration: text(snapshot.transliteration),
      translation: text(snapshot.translation),
      reference: text(snapshot.reference),
    },
  };
}

/** One-line label of the reported content ("Dua · Morning remembrance"). */
export function reportContentLabel(kind: string | null, title: string | null): string {
  const kindLabel = kind ? kind.replace(/_/g, " ") : null;
  if (kindLabel && title) return `${kindLabel} · ${title}`;
  return kindLabel ?? title ?? "—";
}

/** Trim + shorten free text for a table cell ("—" when empty). */
export function truncateText(value: string | null | undefined, max: number): string {
  const trimmed = value?.trim();
  if (!trimmed) return "—";
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

const SIMPLE_EMAIL = /^[^\s@?&#%/\\<>"]+@[^\s@?&#%/\\<>"]+\.[^\s@?&#%/\\<>"]+$/;

/**
 * `mailto:` reply link for a sender address, or null when the address could
 * smuggle extra mailto params (`?cc=`, `&bcc=`) or isn't a plain address.
 */
export function mailtoReplyHref(email: string, subject: string): string | null {
  const address = email.trim();
  if (!SIMPLE_EMAIL.test(address)) return null;
  return `mailto:${address}?subject=${encodeURIComponent(subject)}`;
}

/**
 * Who sent a row (feedback, report …): the masked email of a linked account,
 * `Closed account · <id prefix>` when the email was tombstoned since,
 * `Guest · <id prefix>` for a guest (no email), else the device id prefix.
 */
export function senderLabel(
  row: { userId: string | null; userEmail: string | null; deviceId?: string | null },
  maskEmail: (email: string | null | undefined) => string,
): string {
  if (row.userId) {
    const masked = maskEmail(row.userEmail);
    if (masked !== "—") return masked;
    // maskEmail hides a tombstoned email too — that is a closed account, not a guest.
    const prefix = row.userEmail?.trim() ? "Closed account" : "Guest";
    return `${prefix} · ${row.userId.slice(0, 8)}`;
  }
  const device = row.deviceId ?? "";
  if (!device) return "—";
  return device.length > 16 ? `${device.slice(0, 16)}…` : device;
}

/**
 * Canned replies ordered for a context: replies tagged with one of `tags`
 * first, then the rest — each group keeps its title order.
 */
export function cannedRepliesFor<T extends { tags: string[] | null }>(
  replies: readonly T[],
  tags: readonly string[],
): T[] {
  const wanted = new Set(tags.map((t) => t.toLowerCase()));
  const matches = (reply: T) => (reply.tags ?? []).some((t) => wanted.has(t.toLowerCase()));
  return [...replies.filter(matches), ...replies.filter((r) => !matches(r))];
}

/** Feedback `rating` filter: an exact 1–5 rating, or `low` for 1–2★. */
export function parseFeedbackRatingFilter(raw: string | undefined): {
  rating?: number;
  maxRating?: number;
} {
  const value = raw?.trim();
  if (!value) return {};
  if (value === "low") return { maxRating: 2 };
  if (/^[1-5]$/.test(value)) return { rating: Number(value) };
  return {};
}
