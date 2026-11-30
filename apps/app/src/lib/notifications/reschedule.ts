/**
 * The single entry point for "something changed — rebuild the local reminders".
 *
 * Every caller outside the notification lifecycle (settings writes, madhhab /
 * Hijri changes, excused periods, fasting, rawatib, …) goes through here, so the
 * prefs + location are always read from the stores at run time and a burst of
 * requests in the same tick collapses into one pass. `rescheduleAll` itself is
 * serialized, so a pass never overlaps another one.
 *
 * Every dependency is imported lazily: the scheduler imports the reminder-option
 * readers, which import feature stores that call back into this module, so a
 * static import here would close a require cycle (and pull the scheduler into
 * the startup graph of every store that reschedules).
 */

let queued: Promise<void> | null = null;
/** A request arrived before the stores hydrated; one pass runs once they have. */
let awaitingHydration = false;

async function loadDeps() {
  const [{ rescheduleAll }, { preferencesStore }, { locationStore }] = await Promise.all([
    import("@/notifications/scheduler"),
    import("@/stores/preferences-store"),
    import("@/stores/location-store"),
  ]);
  return { rescheduleAll, preferencesStore, locationStore };
}

type HydratingStore = {
  getState: () => { isReady: boolean };
  subscribe: (listener: () => void) => () => void;
};

const allHydrated = (stores: readonly HydratingStore[]) =>
  stores.every((store) => store.getState().isReady);

/** Runs one reschedule once every store has hydrated (deduped across early requests). */
function rescheduleOnceHydrated(stores: readonly HydratingStore[]): void {
  if (awaitingHydration) return;
  awaitingHydration = true;
  const unsubscribes: (() => void)[] = [];
  const check = () => {
    if (!awaitingHydration || !allHydrated(stores)) return;
    awaitingHydration = false;
    for (const unsubscribe of unsubscribes) unsubscribe();
    requestReminderReschedule();
  };
  for (const store of stores) unsubscribes.push(store.subscribe(check));
  // A store may have hydrated between the caller's check and subscribing.
  check();
}

/**
 * Rebuilds reminders from the current preferences + location. Callers that
 * fire before the previous request has read the stores share its pass. Rejects
 * when the pass fails — use {@link requestReminderReschedule} for
 * fire-and-forget.
 *
 * Before the preferences and location stores have hydrated they hold the
 * defaults (`masterEnabled: false`, the Makkah fallback), and a pass built from
 * them would cancel every armed reminder (MOB-Q-19) — e.g. a tracker refresh or
 * a cold-start external command that runs before boot loaded the preferences.
 * Such a request resolves without touching the OS schedule and one pass runs
 * as soon as both stores are ready.
 */
export function rescheduleReminders(): Promise<void> {
  if (queued) return queued;
  const pass: Promise<void> = loadDeps().then(
    ({ rescheduleAll, preferencesStore, locationStore }) => {
      // From here on the stores are read, so a later request needs its own pass.
      if (queued === pass) queued = null;
      if (!allHydrated([preferencesStore, locationStore])) {
        rescheduleOnceHydrated([preferencesStore, locationStore]);
        return;
      }
      return rescheduleAll(preferencesStore.getState().prefs, locationStore.getState().location);
    },
  );
  queued = pass;
  pass.catch(() => {
    if (queued === pass) queued = null;
  });
  return pass;
}

/** Fire-and-forget {@link rescheduleReminders}; the next foreground pass catches up on failure. */
export function requestReminderReschedule(): void {
  rescheduleReminders().catch(() => {
    // Non-fatal (web / TV no-op, permission revoked, storage hiccup).
  });
}
