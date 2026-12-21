import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { removeKey } from "@/db/store";
import { __resetZikrListsForTests } from "@/lib/zikr-lists";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { flushPendingZikrWrites, trackerStore } from "@/stores/tracker-store";
import { zikrListsStore } from "@/stores/zikr-lists-store";

/** Rehydrates the store from AsyncStorage without wiping it — models an app relaunch. */
export async function loadTrackerStore(): Promise<void> {
  await act(async () => {
    await trackerStore.getState().load();
  });
}

/**
 * Returns the tracker store to a clean, freshly-loaded state: wipes AsyncStorage
 * (offline persistence layer) and rehydrates the store. Wrapped in `act` so
 * store subscribers settle before assertions. Call from `beforeEach`.
 */
export async function resetTrackerStore(): Promise<void> {
  await AsyncStorage.clear();
  await loadTrackerStore();
}

/**
 * Writes coalesced zikr taps (debounced ~400 ms) and their recompute now, inside
 * `act`. Call from `afterEach` in suites that tap counters, so that work never
 * lands after the test file is torn down ("Cannot log after tests are done").
 */
export async function settleTrackerStore(): Promise<void> {
  await act(async () => {
    await flushPendingZikrWrites();
  });
}

/** Snapshot of the tracker store (data + real actions) before any test touched it. */
const pristineTrackerState = trackerStore.getState();

/**
 * Merges `partial` into the tracker store inside `act` — seed data
 * (`qazaCounters`, `prayerStatus` …) or stub actions with `jest.fn()`
 * (components reach actions through `getState()`). Pair with `restoreTrackerStore`.
 */
export async function seedTrackerStore(
  partial: Partial<ReturnType<typeof trackerStore.getState>>,
): Promise<void> {
  await act(async () => {
    trackerStore.setState(partial);
  });
}

/** Puts back the pristine tracker state and real actions. Use in `afterEach`. */
export function restoreTrackerStore(): void {
  trackerStore.setState(pristineTrackerState, true);
}

/**
 * Empties the adhkar lists (built-in list edits + custom lists) and the personal
 * adhkar they resolve against — on disk, in the stores and in the
 * `lib/zikr-lists` snapshot. Call from `beforeEach`.
 */
export async function resetZikrListsStores(): Promise<void> {
  await act(async () => {
    await removeKey(DB_KEYS.zikrLists);
    await removeKey(DB_KEYS.customAdhkar);
    customAdhkarStore.setState({ items: [], isReady: false });
    zikrListsStore.setState({
      customizations: {},
      lists: [],
      days: {},
      isReady: false,
      version: 0,
    });
    __resetZikrListsForTests();
  });
}
