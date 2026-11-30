const mockRescheduleAll = jest.fn();

/** A hydrating store: `isReady` + subscribers, like `createStore`. */
function mockHydratingStore<T extends object>(initial: T) {
  let state = { isReady: true, ...initial };
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState(next: Partial<typeof state>) {
      state = { ...state, ...next };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    listenerCount: () => listeners.size,
  };
}

const mockPreferences = mockHydratingStore({ prefs: { id: "prefs-1" } as Record<string, unknown> });
const mockLocation = mockHydratingStore({ location: { id: "loc-1" } as Record<string, unknown> });

jest.mock("@/notifications/scheduler", () => ({
  rescheduleAll: (...args: unknown[]) => mockRescheduleAll(...args),
}));
jest.mock("@/stores/preferences-store", () => ({ preferencesStore: mockPreferences }));
jest.mock("@/stores/location-store", () => ({ locationStore: mockLocation }));

import { requestReminderReschedule, rescheduleReminders } from "./reschedule";

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  mockRescheduleAll.mockReset();
  mockRescheduleAll.mockResolvedValue(undefined);
  mockPreferences.setState({ isReady: true, prefs: { id: "prefs-1" } });
  mockLocation.setState({ isReady: true, location: { id: "loc-1" } });
});

describe("rescheduleReminders", () => {
  it("reschedules with the prefs and location in the stores when the pass runs", async () => {
    const pass = rescheduleReminders();
    // Written after the request, before the pass reads the stores.
    mockPreferences.setState({ prefs: { id: "prefs-2" } });
    await pass;
    expect(mockRescheduleAll).toHaveBeenCalledWith({ id: "prefs-2" }, { id: "loc-1" });
  });

  it("collapses requests made before the pass starts into one pass", async () => {
    const first = rescheduleReminders();
    const second = rescheduleReminders();
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(mockRescheduleAll).toHaveBeenCalledTimes(1);
  });

  it("runs a fresh pass for a request made after the previous one started", async () => {
    await rescheduleReminders();
    await rescheduleReminders();
    expect(mockRescheduleAll).toHaveBeenCalledTimes(2);
  });

  it("rejects with the scheduler's error and recovers for the next request", async () => {
    mockRescheduleAll.mockRejectedValueOnce(new Error("no permission"));
    await expect(rescheduleReminders()).rejects.toThrow("no permission");
    await expect(rescheduleReminders()).resolves.toBeUndefined();
    expect(mockRescheduleAll).toHaveBeenCalledTimes(2);
  });
});

describe("rescheduleReminders before the stores hydrate (MOB-Q-19)", () => {
  it.each([
    ["preferences", mockPreferences],
    ["location", mockLocation],
  ])("never builds from default %s — it waits, then runs one pass", async (_label, store) => {
    store.setState({ isReady: false });

    // e.g. a tracker refresh and a cold-start external command, both before boot.
    await expect(rescheduleReminders()).resolves.toBeUndefined();
    await rescheduleReminders();
    expect(mockRescheduleAll).not.toHaveBeenCalled();

    store.setState({ isReady: true });
    await flush();

    expect(mockRescheduleAll).toHaveBeenCalledTimes(1);
    expect(mockRescheduleAll).toHaveBeenCalledWith({ id: "prefs-1" }, { id: "loc-1" });
    // The hydration wait cleaned up after itself.
    expect(mockPreferences.listenerCount()).toBe(0);
    expect(mockLocation.listenerCount()).toBe(0);
  });

  it("waits until both stores are ready", async () => {
    mockPreferences.setState({ isReady: false });
    mockLocation.setState({ isReady: false });
    await rescheduleReminders();

    mockPreferences.setState({ isReady: true });
    await flush();
    expect(mockRescheduleAll).not.toHaveBeenCalled();

    mockLocation.setState({ isReady: true });
    await flush();
    expect(mockRescheduleAll).toHaveBeenCalledTimes(1);
  });
});

describe("requestReminderReschedule", () => {
  it("is fire-and-forget and swallows failures", async () => {
    mockRescheduleAll.mockRejectedValueOnce(new Error("boom"));
    expect(() => requestReminderReschedule()).not.toThrow();
    await flush();
    expect(mockRescheduleAll).toHaveBeenCalledTimes(1);
  });
});
