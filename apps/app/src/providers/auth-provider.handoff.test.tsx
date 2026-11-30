import { ApiError } from "@munib-tracker/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import type { StoredSession } from "@/auth/session-store";
import { resetDatabase } from "@/db";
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
 * D47 device handoff (amended 2026-11-30, MOB-SEC-4): the real owner marker
 * (`lib/auth/local-data-owner.ts`) and the real AsyncStorage DB, with the
 * network and the full wipe mocked. `runSync` records what was on disk when it
 * ran — the records a push would have sent.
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

describe("D47 device handoff", () => {
  it("guest → first sign-up keeps the guest's data (the link keeps the user id)", async () => {
    const { result } = await setup();
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    api.linkAccount.mockResolvedValueOnce(userDto("g1"));

    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok" }),
    );

    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(await logsOnDisk()).toEqual(LOGS_OF_A);
    expect(syncsFor("g1")).toEqual([{ userId: "g1", logs: LOGS_OF_A }]);
    expect(result.current.localDataReplaced).toBe(false);
  });

  it("the same account signing out and back in keeps its data", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup(accountA);

    await perform(() => result.current.signOut());
    expect(result.current.isGuest).toBe(true);
    // As a guest, `/auth/link` for A's identity answers with A's existing session.
    api.linkAccount.mockResolvedValueOnce(userDto("a1"));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok" }),
    );

    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(await logsOnDisk()).toEqual(LOGS_OF_A);
    expect(syncsFor("a1").at(-1)).toEqual({ userId: "a1", logs: LOGS_OF_A });
  });

  it("A signs out, B signs in: A's data is wiped before any sync for B", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup(accountA);
    await perform(() => result.current.signOut());
    mockState.order = [];

    api.linkAccount.mockResolvedValueOnce(userDto("b1"));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
    );

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
    expect(syncsFor("b1")).toEqual([{ userId: "b1", logs: null }]);
    expect(await logsOnDisk()).toBeNull();
    expect(result.current.session?.userId).toBe("b1");
    expect(result.current.localDataReplaced).toBe(true);
    expect((await readLocalDataOwner())?.userId).toBe("b1");
  });

  it("guest data never flows into an existing, different account (link answered with B)", async () => {
    const { result } = await setup();
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    api.linkAccount.mockResolvedValueOnce(userDto("b1"));

    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
    );

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
    expect(syncsFor("b1")).toEqual([{ userId: "b1", logs: null }]);
  });

  it("finishes an interrupted handoff at the next launch before syncing (crash safety)", async () => {
    // Killed after B's session was saved, before A's data was wiped.
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);

    const { result } = await setup(buildStoredSession({ userId: "b1", accessToken: "access-b1" }));

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
    expect(syncsFor("b1")).toEqual([{ userId: "b1", logs: null }]);
    expect(result.current.localDataReplaced).toBe(true);
  });

  it("a failed wipe aborts the sign-in and nothing syncs into the new account", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup(accountA);
    await perform(() => result.current.signOut());
    mockState.syncSaw = [];
    wipeLocalDeviceData.mockRejectedValueOnce(new Error("disk full"));
    api.linkAccount.mockResolvedValueOnce(userDto("b1"));

    await act(async () => {
      await expect(
        result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
      ).rejects.toThrow("disk full");
    });
    await flush();

    expect(syncsFor("b1")).toEqual([]);
    expect(result.current.isAuthenticated).toBe(false);
    expect((await readLocalDataOwner())?.userId).toBe("a1");
  });

  it("the sync guard waits for a handoff still running and never pushes the old data", async () => {
    await seedOwner("a1", "user");
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    const { result } = await setup(accountA);
    await perform(() => result.current.signOut());
    mockState.order = [];

    let releaseWipe!: () => void;
    wipeLocalDeviceData.mockImplementationOnce(async () => {
      mockState.order.push("wipe");
      await new Promise<void>((resolve) => {
        releaseWipe = resolve;
      });
      await resetDatabase();
    });
    api.linkAccount.mockResolvedValueOnce(userDto("b1"));

    let signIn!: Promise<void>;
    await act(async () => {
      signIn = result.current.completeSocialSession("google", "accessToken", {
        accessToken: "tok-b",
      });
      await new Promise((resolve) => setImmediate(resolve));
    });
    // B's session is saved; a foreground/reconnect sync fires mid-wipe.
    let sync!: Promise<unknown>;
    await act(async () => {
      sync = result.current.syncNow();
      await new Promise((resolve) => setImmediate(resolve));
    });
    expect(syncsFor("b1")).toEqual([]);

    await act(async () => {
      releaseWipe();
      await signIn;
      await sync;
    });
    await flush();

    expect(syncsFor("b1").length).toBeGreaterThan(0);
    expect(syncsFor("b1").every((entry) => (entry as { logs: unknown }).logs === null)).toBe(true);
    expect(mockState.order[0]).toBe("wipe");
  });

  it("TV pairing into an account wipes the TV's guest data first", async () => {
    const { result } = await setup();
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);

    await perform(() => result.current.applySessionDto(userDto("b1")));

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
  });

  it("account deletion releases the device to the next guest, whose first sign-up keeps data", async () => {
    await seedOwner("a1", "user");
    const { result } = await setup(accountA);
    api.requestGuestSession.mockResolvedValueOnce(guestDto("g9"));

    await perform(() => result.current.deleteAccount({} as never));

    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "g9", kind: "guest" });
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    api.linkAccount.mockResolvedValueOnce(userDto("g9"));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok" }),
    );
    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
    expect(await logsOnDisk()).toEqual(LOGS_OF_A);
  });

  it("the notice stays owed across a restart until acknowledged", async () => {
    await AsyncStorage.setItem(
      LOCAL_DATA_OWNER_KEY,
      JSON.stringify({ v: 1, userId: "b1", kind: "user", notice: true }),
    );
    const { result } = await setup(buildStoredSession({ userId: "b1" }));
    expect(result.current.localDataReplaced).toBe(true);

    await perform(() => result.current.acknowledgeLocalDataReplaced());

    expect(result.current.localDataReplaced).toBe(false);
    expect((await readLocalDataOwner())?.notice).toBeUndefined();
  });

  it("a 401 link fallback to a fresh sign-in into another account also wipes first", async () => {
    const { result } = await setup();
    await writeJSON(DB_KEYS.prayerLogs, LOGS_OF_A);
    api.linkAccount.mockRejectedValueOnce(new ApiError("unusable guest", 401));
    api.authGoogle.mockResolvedValueOnce(userDto("b1"));

    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "tok-b" }),
    );

    expect(mockState.order).toEqual(["wipe", "sync:b1"]);
  });
});
