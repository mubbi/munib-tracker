import { PrayerRepository } from "@/db";
import { DB_KEYS } from "@/db/keys";
import { readJSON, removeKey, writeJSON } from "@/db/store";
import i18n from "@/i18n";
import { AUTO_QAZA_ROUTE, autoQazaNoticeText } from "@/lib/notifications/auto-qaza-reminders";
import { settingHref } from "@/lib/settings/routes";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";
import { trackerStore } from "@/stores/tracker-store";

import { logLookup } from "./reminder-options";
import {
  AUTO_QAZA_MAX_LOOKBACK_MS,
  type AutoQazaWindow,
  autoQazaActive,
  autoQazaReminderId,
  autoQazaWindows,
  autoQazaWitrChoice,
  groupAutoQazaWindows,
  isAutoQazaDue,
  isAutoQazaEnabled,
} from "./rules";

/** Settings row for "Include Witr" (the ask notice opens it). */
export const AUTO_QAZA_WITR_SETTING_ID = "fiqh.qaza.autoAddWitr";
/** Inbox id of the one-time "should Witr count?" question (the inbox dedupes by id). */
export const AUTO_QAZA_WITR_ASK_ID = "autoQaza-witr-ask";

/**
 * The auto-qaza pass: marks every fard whose time ended since the last check
 * and is still unmarked as "missed" with the qaza debt added (the same as
 * Missed → "Yes, add to Qaza"), flagged `autoQaza`, then posts one in-app
 * notification per Salah. Never the "qaza" status: that means "prayed late as
 * qaza" and counts as prayed for streaks, Circles and stats.
 *
 * A device-local watermark (`DB_KEYS.autoQazaCheckedAt`) makes each ended window
 * judged exactly once: turning the setting on never back-fills old days, and a
 * Salah the user later sets back to "not marked" is not re-marked. The watermark
 * is set when the setting turns on and cleared when it turns off.
 */

export type AutoQazaDeliver = (input: {
  kind: "reminder";
  id: string;
  title: string;
  body: string;
  route: string;
}) => Promise<unknown>;

/** In-app inbox id: the OS notice's id, so a foreground fire and the pass share one row. */
export function autoQazaInboxId(window: Pick<AutoQazaWindow, "prayerId" | "date">): string {
  return `os-${autoQazaReminderId(window.prayerId, window.date)}`;
}

async function readWatermark(): Promise<Date | null> {
  const iso = await readJSON<string | null>(DB_KEYS.autoQazaCheckedAt, null);
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : new Date(at);
}

/** Starts (`now`) or clears (`null`) the watermark — called when the setting flips. */
export async function resetAutoQazaWatermark(now: Date | null = new Date()): Promise<void> {
  if (now) await writeJSON(DB_KEYS.autoQazaCheckedAt, now.toISOString());
  else await removeKey(DB_KEYS.autoQazaCheckedAt);
}

async function pass(deliver: AutoQazaDeliver | undefined, now: Date): Promise<AutoQazaWindow[]> {
  const prefsState = preferencesStore.getState();
  const locationState = locationStore.getState();
  if (!prefsState.isReady || !locationState.isReady || !trackerStore.getState().isReady) return [];

  const prefs = prefsState.prefs;
  if (!isAutoQazaEnabled(prefs)) {
    if (await readWatermark()) await resetAutoQazaWatermark(null);
    return [];
  }

  const checkedAt = await readWatermark();
  // Turned on elsewhere (synced) or before this build: start judging from now.
  if (!checkedAt) {
    await resetAutoQazaWatermark(now);
    return [];
  }

  const location = locationState.location;
  // Excused period or no real location: nothing to judge — move the watermark on
  // so those hours are never judged later.
  if (!autoQazaActive(prefs, location)) {
    await resetAutoQazaWatermark(now);
    return [];
  }

  const from = new Date(Math.max(checkedAt.getTime(), now.getTime() - AUTO_QAZA_MAX_LOOKBACK_MS));
  // Witr: included on an explicit / madhhab "yes"; undecided (`null`) ⇒ judged
  // only to know whether to ask, never marked.
  const witrChoice = autoQazaWitrChoice(prefs);
  const windows = autoQazaWindows(location, from, now, { witr: witrChoice !== false });
  const marked: AutoQazaWindow[] = [];
  let askAboutWitr = false;
  if (windows.length > 0) {
    const getLog = logLookup(await PrayerRepository.getAll());
    for (const window of windows) {
      if (!isAutoQazaDue(window, getLog)) continue;
      if (window.prayerId === "witr" && witrChoice !== true) {
        askAboutWitr = true;
        continue;
      }
      await trackerStore.getState().setPrayerStatusOnDate(window.date, window.prayerId, "missed", {
        addToQaza: true,
        auto: true,
      });
      marked.push(window);
    }
  }
  await resetAutoQazaWatermark(now);

  if (deliver) {
    for (const group of groupAutoQazaWindows(marked)) {
      const [first] = group.prayers;
      if (!first) continue;
      await deliver({
        kind: "reminder",
        id: autoQazaInboxId({ prayerId: first, date: group.date }),
        ...autoQazaNoticeText(group.prayers),
        route: AUTO_QAZA_ROUTE,
      });
    }
    if (askAboutWitr) {
      await deliver({
        kind: "reminder",
        id: AUTO_QAZA_WITR_ASK_ID,
        title: i18n.t("autoQaza.witr.askTitle"),
        body: i18n.t("autoQaza.witr.askBody"),
        route: settingHref(AUTO_QAZA_WITR_SETTING_ID),
      });
    }
  }
  return marked;
}

let chain: Promise<unknown> = Promise.resolve();

/** Runs one pass, serialized so overlapping triggers never judge a window twice. */
export function runAutoQazaPass(
  options: { deliver?: AutoQazaDeliver; now?: () => Date } = {},
): Promise<AutoQazaWindow[]> {
  const run = chain.then(() => pass(options.deliver, options.now?.() ?? new Date()));
  chain = run.catch(() => undefined);
  return run;
}

/** The next moment a fard's time ends after `now` (to re-run the pass while the app is open). Witr ends with Isha. */
export function nextAutoQazaCheckAt(now = new Date()): Date | null {
  const prefs = preferencesStore.getState().prefs;
  const location = locationStore.getState().location;
  if (!autoQazaActive(prefs, location)) return null;
  const [next] = autoQazaWindows(location, now, new Date(now.getTime() + 36 * 60 * 60 * 1000));
  return next?.endsAt ?? null;
}
