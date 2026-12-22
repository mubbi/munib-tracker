import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import type { StoredSession } from "@/auth/session-store";
import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  __resetLocalDataOwnerQueueForTests,
  LOCAL_DATA_OWNER_KEY,
  readLocalDataOwner,
} from "@/lib/auth/local-data-owner";
import { AuthProvider, useAuth } from "@/providers/auth-provider";
import { captureAppStateListener } from "@/test-support/app-state";
import {
  buildAuthSessionDto,
  buildAuthUser,
  buildStoredSession,
} from "@/test-support/fixtures/auth";

/**
 * D47 device handoff through the provider (MOB-SEC-4), the paths
 * `auth-provider.handoff.test.tsx` leaves out: a wipe that fails at launch
 * falls back to a guest and never syncs, the next sign-in into that account
 * wipes again, a guest session survives a marker it can't write, and installs
 * from before the owner marker. Real owner marker + AsyncStorage DB; network
 * and the full wipe mocked. `runSync` records what was on disk when it ran.
 */

jest.unmock("@/providers/auth-provider");

const mockState: { session: StoredSession | null; syncSaw: unknown[]; order: string[] } = {
  session: null,
  syncSaw: [],
  order: [],
};

jest.mock("@munib-tracker/api-client", () => ({
  ...jest.requireActual("@munib-tracker/api-client"),
  setTokenRefresher: jest.fn(),
}));

jest.mock("@/auth/session-store", () => {
  class SessionPersistError extends Error {}
  return {
    SessionPersistError,
    SessionStore: {
      get: jest.fn(async () => mockState.session),
      set: jest.fn(async (s: StoredSession) => {
        mockState.session = s;
      }),
      clear: jest.fn(async () => {
        mockState.session = null;
      }),
      getDeviceId: jest.fn(async () => "device-1"),
    },
  };
});

jest.mock("@/api/endpoints", () => ({
  authApple: jest.fn(),
  authAppleOauth: jest.fn(),
  authGoogle: jest.fn(),
  authGoogleOauth: jest.fn(),
  completeOAuth: jest.fn(),
  deleteAccount: jest.fn(async () => undefined),
  getCurrentUser: jest.fn(),
  linkAccount: jest.fn(),
  logout: jest.fn(async () => undefined),
  refreshSession: jest.fn(),
  requestGuestSession: jest.fn(),
  resetAppData: jest.fn(async () => undefined),
  WEB_COOKIE_SESSION_TOKEN: "cookie",
}));

jest.mock("@/features/reviews/lib/reviewEngagementBridge", () => ({
  recordReviewErrorMarker: jest.fn(),
}));
jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => true }));
jest.mock("@/lib/auth/auth-session-bootstrap", () => ({}));
jest.mock("@/lib/cloud-api-reload-gate", () => ({ isAppReloadInProgress: () => false }));
jest.mock("@/lib/report-oss-content-download-failure", () => ({
  flushPendingOssContentFailures: jest.fn(),
}));
jest.mock("@/lib/notifications/register-push-token", () => ({
  unregisterPushTokenWithApi: jest.fn(async () => undefined),
  unsubscribeWebPushSubscription: jest.fn(async () => undefined),
}));
jest.mock("@/lib/surface-push/register", () => ({
  deleteSurfacePushRegistration: jest.fn(async () => undefined),
}));
jest.mock("@/lib/in-app-notifications/storage", () => ({
  ...jest.requireActual("@/lib/in-app-notifications/storage"),
  removeServerInAppNotifications: jest.fn(async () => undefined),
}));

// Records what a push would have sent: the prayer logs on disk when sync ran.
jest.mock("@/sync/sync-engine", () => ({
  runSync: jest.fn(async (session: { userId: string }) => {
    const { readJSON: read } = jest.requireActual("@/db/store");
    const { DB_KEYS: keys } = jest.requireActual("@/db/keys");
    mockState.syncSaw.push({ userId: session.userId, logs: await read(keys.prayerLogs, null) });
    mockState.order.push(`sync:${session.userId}`);
    return { status: "ok", pushed: 0, pulled: 0, conflicts: 0 };
  }),
}));

// The full wipe (`wipeLocalDeviceData`) minus native/file side effects: the DB reset.
jest.mock("@/lib/wipe-local-data", () => ({
  wipeLocalDeviceData: jest.fn(async () => {
    mockState.order.push("wipe");
    const db = jest.requireActual("@/db");
    await db.resetDatabase();
  }),
}));

const api = jest.requireMock("@/api/endpoints") as Record<string, jest.Mock>;
const { wipeLocalDeviceData } = jest.requireMock("@/lib/wipe-local-data") as {
  wipeLocalDeviceData: jest.Mock;
};

const sessionStore = jest.requireMock("@/auth/session-store").SessionStore as Record<
  string,
  jest.Mock
>;
const { removeServerInAppNotifications } = jest.requireMock(
  "@/lib/in-app-notifications/storage",
) as { removeServerInAppNotifications: jest.Mock };

const LOGS_OF_A = { "fajr::2026-11-29": { prayerId: "fajr", status: "prayed" } };

const accountA = buildStoredSession({ userId: "a1", accessToken: "access-a" });
const userDto = (userId: string) =>
  buildAuthSessionDto({
    userId,
    accessToken: `access-${userId}`,
    refreshToken: `refresh-${userId}`,
  });
const guestDto = (userId: string) =>
  buildAuthSessionDto({
    userId,
    accountType: "guest",
    provider: undefined,
    accessToken: `access-${userId}`,
    refreshToken: `refresh-${userId}`,
  });

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
}

async function perform<T>(action: () => Promise<T>): Promise<T> {
  let value!: T;
  await act(async () => {
    value = await action();
  });
  await flush();
  return value;
}

async function setup(stored: StoredSession | null = null) {
  mockState.session = stored;
  const utils = await renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(utils.result.current.isReady).toBe(true));
  await flush();
  return utils;
}

async function seedOwner(userId: string, kind: "guest" | "user") {
  await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, JSON.stringify({ v: 1, userId, kind }));
}

const logsOnDisk = () => readJSON(DB_KEYS.prayerLogs, null);
const syncsFor = (userId: string) =>
  mockState.syncSaw.filter((entry) => (entry as { userId: string }).userId === userId);

beforeEach(async () => {
  jest.clearAllMocks();
  captureAppStateListener();
  await AsyncStorage.clear();
  __resetLocalDataOwnerQueueForTests();
  Object.assign(mockState, { session: null, syncSaw: [], order: [] });
  api.requestGuestSession.mockResolvedValue(guestDto("g1"));
  api.getCurrentUser.mockImplementation(async () => buildAuthUser());
  api.refreshSession.mockImplementation(async (token: string) =>
    token.startsWith("refresh-g") ? guestDto(token.slice("refresh-".length)) : userDto("a1"),
  );
});

const setItem = jest.mocked(AsyncStorage.setItem);

/** Makes every owner-marker write reject (other keys still write) until the returned restore. */
function failOwnerWrites(): () => void {
  const original = setItem.getMockImplementation();
  setItem.mockImplementation(async (key: string, value: string) => {
    if (key === LOCAL_DATA_OWNER_KEY) throw new Error("disk full");
    return original?.(key, value);
  });
  return () => setItem.mockImplementation(original as never);
}

describe("D47 handoff — failures and legacy installs", () => {
  it("a wipe that fails at launch drops the account session for a guest and syncs nothing", async () => {
    // B's session was saved, but A's data is still here and can't be erased.
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    wipeLocalDeviceData.mockRejectedValueOnce(new Error("disk full"));

    const { result } = await setup(buildStoredSession({ userId: "b1", accessToken: "access-b1" }));

    expect(wipeLocalDeviceData).toHaveBeenCalledTimes(1);
    expect(mockState.syncSaw).toEqual([]);
    expect(api.getCurrentUser).not.toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.session).toMatchObject({ userId: "g1", accountType: "guest" });
    expect(mockState.session).toMatchObject({ userId: "g1", accountType: "guest" });
    expect(result.current.localDataReplaced).toBe(false);
    // Still A's data, still marked as A's: nothing was handed to B.
    expect((await readLocalDataOwner())?.userId).toBe("a1");
    expect(await logsOnDisk()).toEqual(LOGS_OF_A);
  });

  it("after that fallback, signing in to the account again repeats the wipe before any sync", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    wipeLocalDeviceData.mockRejectedValueOnce(new Error("disk full"));
    const { result } = await setup(buildStoredSession({ userId: "b1", accessToken: "access-b1" }));
    mockState.order = [];

    api.linkAccount.mockResolvedValueOnce(userDto("b1"));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
    );

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
    expect(syncsFor("b1")).toEqual([{ userId: "b1", logs: null }]);
    expect(result.current.localDataReplaced).toBe(true);
    expect((await readLocalDataOwner())?.userId).toBe("b1");
  });

  it("a guest session survives an owner marker it can't write at launch", async () => {
    await seedOwner("g0", "guest");
    const restore = failOwnerWrites();
    try {
      const { result } = await setup(
        buildStoredSession({ userId: "g1", accountType: "guest", provider: undefined }),
      );

      expect(result.current.session).toMatchObject({ userId: "g1", accountType: "guest" });
      expect(api.requestGuestSession).not.toHaveBeenCalled();
    } finally {
      restore();
    }
    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(mockState.syncSaw).toEqual([]);
    expect((await readLocalDataOwner())?.userId).toBe("g0");
  });

  it("applying a guest session survives an owner marker it can't write", async () => {
    const { result } = await setup();
    const restore = failOwnerWrites();
    try {
      await perform(() => result.current.applySessionDto(guestDto("g2")));
    } finally {
      restore();
    }

    expect(result.current.session).toMatchObject({ userId: "g2", accountType: "guest" });
    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
  });

  it("an account session whose owner can't be recorded is dropped and never syncs", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup();
    const restore = failOwnerWrites();
    let failure: unknown;
    try {
      await act(async () => {
        failure = await result.current
          .applySessionDto(userDto("b1"))
          .then(() => null)
          .catch((error: unknown) => error);
      });
      await flush();
    } finally {
      restore();
    }

    expect(String(failure)).toContain("disk full");
    expect(syncsFor("b1")).toEqual([]);
    expect(result.current.isAuthenticated).toBe(false);
    expect(mockState.session?.accountType).not.toBe("user");
  });

  it("an install from before the marker keeps the data of the account that last synced it", async () => {
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "a1" });
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);

    const { result } = await setup(accountA);

    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(syncsFor("a1")).toEqual([{ userId: "a1", logs: LOGS_OF_A }]);
    expect(result.current.localDataReplaced).toBe(false);
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
  });

  it("an install from before the marker, last synced by another account, wipes before syncing", async () => {
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "a0" });
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);

    const { result } = await setup(accountA);

    expect(mockState.order).toEqual(["wipe", "sync:a1"]);
    expect(syncsFor("a1")).toEqual([{ userId: "a1", logs: null }]);
    expect(result.current.localDataReplaced).toBe(true);
  });

  it("an install from before the marker that never synced is taken by the signed-in account", async () => {
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);

    await setup(accountA);

    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(syncsFor("a1")).toEqual([{ userId: "a1", logs: LOGS_OF_A }]);
  });

  it("a wipe and a session clear that both fail at launch still never sync A's data into B", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    wipeLocalDeviceData.mockRejectedValueOnce(new Error("disk full"));
    sessionStore.clear.mockRejectedValueOnce(new Error("keychain locked"));

    const { result } = await setup(buildStoredSession({ userId: "b1", accessToken: "access-b1" }));

    expect(mockState.syncSaw).toEqual([]);
    expect(await logsOnDisk()).toEqual(LOGS_OF_A);
    expect((await readLocalDataOwner())?.userId).toBe("a1");

    // B's session could not be cleared, but every sync re-runs the handoff first.
    await perform(() => result.current.syncNow());
    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
    expect(syncsFor("b1")).toEqual([{ userId: "b1", logs: null }]);
  });

  it("a failed sign-in wipe whose session clear also fails still rejects and never leaks", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup();
    mockState.syncSaw = [];
    wipeLocalDeviceData.mockRejectedValueOnce(new Error("disk full"));
    sessionStore.clear.mockRejectedValueOnce(new Error("keychain locked"));
    api.linkAccount.mockResolvedValueOnce(userDto("b1"));

    await act(async () => {
      await expect(
        result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
      ).rejects.toThrow("disk full");
    });
    await flush();

    expect(syncsFor("b1").every((entry) => (entry as { logs: unknown }).logs === null)).toBe(true);
  });

  it("a new guest session survives an owner marker it can't write", async () => {
    const restore = failOwnerWrites();
    try {
      const { result } = await setup();
      expect(result.current.session).toMatchObject({ userId: "g1", accountType: "guest" });
    } finally {
      restore();
    }
    expect(await readLocalDataOwner()).toBeNull();
  });

  it("acknowledging the handoff notice hides it even when the marker can't be updated", async () => {
    await AsyncStorage.setItem(
      LOCAL_DATA_OWNER_KEY,
      JSON.stringify({ v: 1, userId: "b1", kind: "user", notice: true }),
    );
    const { result } = await setup(buildStoredSession({ userId: "b1" }));
    expect(result.current.localDataReplaced).toBe(true);

    const restore = failOwnerWrites();
    try {
      await perform(() => result.current.acknowledgeLocalDataReplaced());
    } finally {
      restore();
    }

    expect(result.current.localDataReplaced).toBe(false);
    // Still owed on disk: the notice shows once more at the next launch.
    expect((await readLocalDataOwner())?.notice).toBe(true);
  });

  it("deleting the account still signs out when the owner can't be released", async () => {
    await seedOwner("a1", "user");
    const { result } = await setup(accountA);
    const restore = failOwnerWrites();
    let outcome: unknown;
    try {
      outcome = await perform(() => result.current.deleteAccount({} as never));
    } finally {
      restore();
    }

    expect(outcome).toBe("ok");
    expect(api.deleteAccount).toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(false);
    // Not released, so the account's data stays parked under it — never the next guest's.
    expect((await readLocalDataOwner())?.userId).toBe("a1");
  });

  it("signing out still finishes when the server inbox can't be removed", async () => {
    await seedOwner("a1", "user");
    const { result } = await setup(accountA);
    removeServerInAppNotifications.mockRejectedValueOnce(new Error("storage error"));

    await perform(() => result.current.signOut());

    expect(removeServerInAppNotifications).toHaveBeenCalled();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.session).toMatchObject({ accountType: "guest" });
  });
});
