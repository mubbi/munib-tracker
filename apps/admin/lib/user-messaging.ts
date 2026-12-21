import {
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  ADMIN_BROADCAST_TITLE_MAX,
  isAdminBroadcastInternalScreen,
} from "@munib-tracker/shared/admin-broadcasts";
import { internalScreenOptionLabel } from "./notifications/internalScreens";

/**
 * "Message this user" (support → one person's in-app inbox, optionally pushed).
 * Pure parsing / limits shared by the form and the server action — no DB.
 *
 * The row uses kind `system`: the app renders it like other system notices
 * (unknown kinds also fall back to `system`, apps/app/src/lib/notifications-api.ts).
 * A link may only name a screen from the broadcast allowlist, which the app
 * enforces on its side too.
 */

export const USER_MESSAGE_KIND = "system";
/** Same limit as a broadcast title, so a push banner shows it whole. */
export const USER_MESSAGE_TITLE_MAX = ADMIN_BROADCAST_TITLE_MAX;
/** The inbox shows the full text; a push banner previews the first ~178 characters. */
export const USER_MESSAGE_BODY_MAX = 500;
/** Prefix of the per-message `dedupeKey` (`admin:message:<uuid>`). */
export const USER_MESSAGE_DEDUPE_PREFIX = "admin:message:";

export const USER_MESSAGE_LINKS: readonly { value: string; label: string }[] = [
  { value: "", label: "No link (opens the inbox)" },
  ...ADMIN_BROADCAST_INTERNAL_SCREENS.map((screen) => ({
    value: screen,
    label: internalScreenOptionLabel(screen),
  })),
];

export type UserMessageInput = {
  title: string;
  body: string;
  /** Allowlisted in-app screen, or null for no link. */
  href: string | null;
  push: boolean;
};

export type ParsedUserMessage = { ok: true; value: UserMessageInput } | { ok: false };

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
}

/** Validate the compose form. Anything out of bounds is rejected, never truncated. */
export function parseUserMessage(raw: {
  title?: unknown;
  body?: unknown;
  href?: unknown;
  push?: unknown;
}): ParsedUserMessage {
  const title = text(raw.title);
  const body = text(raw.body);
  const hrefRaw = text(raw.href);
  if (!title || title.length > USER_MESSAGE_TITLE_MAX) return { ok: false };
  if (!body || body.length > USER_MESSAGE_BODY_MAX) return { ok: false };
  if (hrefRaw && !isAdminBroadcastInternalScreen(hrefRaw)) return { ok: false };
  return {
    ok: true,
    value: {
      title,
      body,
      href: hrefRaw || null,
      push: raw.push === true || raw.push === "on" || raw.push === "1",
    },
  };
}

/** `routeData` for the inbox row: the link (if any) plus a source marker. */
export function userMessageRouteData(input: Pick<UserMessageInput, "href">) {
  return input.href ? { href: input.href, source: "admin_message" } : { source: "admin_message" };
}

export function userMessageDedupeKey(messageId: string): string {
  return `${USER_MESSAGE_DEDUPE_PREFIX}${messageId}`;
}
