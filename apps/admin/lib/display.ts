export type DisplayBadgeVariant = "default" | "brand" | "warning" | "danger" | "muted";

/** Title-case a snake_case enum value for display. */
export function humanizeEnum(value: string): string {
  return value.replace(/_/g, " ");
}

export function feedbackRatingVariant(rating: number): DisplayBadgeVariant {
  if (rating <= 1) return "danger";
  if (rating === 2) return "warning";
  return "muted";
}

export function contactMessageStatusVariant(status: string): DisplayBadgeVariant {
  if (status === "new") return "warning";
  if (status === "in_progress") return "default";
  if (status === "closed") return "brand";
  return "muted";
}

export function contentReportStatusVariant(status: string): DisplayBadgeVariant {
  if (status === "completed") return "brand";
  if (status === "spam" || status === "cancelled") return "danger";
  if (status === "in_progress" || status === "in_review") return "warning";
  return "default";
}

/** `push_tokens.platform` ("expo" / "web") as admins know it. */
export function pushTokenKindLabel(kind: string | null | undefined): string {
  if (kind === "expo") return "Expo push";
  if (kind === "web") return "Web Push";
  return kind || "Unknown";
}

/** `push_tokens.clientPlatform` (ios / android / web; NULL on older builds). */
export function clientOsLabel(platform: string | null | undefined): string {
  if (platform === "ios") return "iOS";
  if (platform === "android") return "Android";
  if (platform === "web") return "Web";
  return platform || "Unknown (older app)";
}
