import {
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  type AdminBroadcastInternalScreen,
  requiresNewAppForInternalScreen,
} from "@munib-tracker/shared/admin-broadcasts";

/**
 * Readable names for the in-app screens a broadcast or user message may open
 * (D87). Pure and client-safe — used by the broadcast wizard and "Message this user".
 */
export const INTERNAL_SCREEN_LABELS: Record<AdminBroadcastInternalScreen, string> = {
  "/": "Home",
  "/notifications": "Inbox",
  "/settings": "Settings",
  "/settings/my-reports": "My reports",
  "/quran": "Qur'an",
  "/hadith": "Hadith",
  "/dua": "Duas",
  "/zikr": "Zikr",
  "/adhkar-builder": "Adhkar builder",
  "/search": "Search",
  "/tracker": "Salah tracker",
  "/library": "Library",
  "/qaza": "Qaza",
  "/fasting": "Fasting",
  "/calendar": "Islamic calendar",
  "/events": "Events",
  "/masjids": "Masjid finder",
  "/circles": "Circles",
  "/khatm-groups": "Group khatm",
  "/names-of-allah": "Names of Allah",
  "/duroods": "Duroods",
  "/habits": "Habits",
  "/learn-quran": "Learn Qur'an",
  "/achievements": "Achievements",
  "/history": "History",
};

export const NEW_APP_SCREEN_NOTE =
  "Only app versions released after Dec 2026 open this screen; older ones just show the message.";

/** "Masjid finder (/masjids)", with a marker for screens older builds won't open. */
export function internalScreenOptionLabel(screen: AdminBroadcastInternalScreen): string {
  const base = `${INTERNAL_SCREEN_LABELS[screen]} (${screen})`;
  return requiresNewAppForInternalScreen(screen) ? `${base} — new app versions` : base;
}

/** The note to show for `screen`, or null when every app build opens it. */
export function internalScreenNote(screen: string | null | undefined): string | null {
  return screen && requiresNewAppForInternalScreen(screen) ? NEW_APP_SCREEN_NOTE : null;
}

export { ADMIN_BROADCAST_INTERNAL_SCREENS };
