import { ApiError } from "@munib-tracker/api-client";
import { act, render, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import type { StoredSession } from "@/auth/session-store";
import { __resetTrackingChangesForTests, markTrackingChanged } from "@/lib/sync/tracking-changes";
import {
  AuthProvider,
  GUEST_RATE_LIMIT_COOLDOWN_MS,
  GUEST_RETRY_BACKOFF_MS,
  guestRetryDelayMs,
  useAuth,
} from "@/providers/auth-provider";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { type BrowserOptions, DESKTOP_CHROME_UA, installBrowser } from "@/test-support/browser";
import {
  buildAuthSessionDto,
  buildAuthUser,
  buildGuestSession,
  buildStoredSession,
} from "@/test-support/fixtures/auth";
import { usePlatform } from "@/test-support/platform";

jest.unmock("@/providers/auth-provider");

type Refresher = (() => Promise<string | null>) | null;

/** Mutable world the module mocks read from (in-memory session store, gates). */
const mockState: {
  session: StoredSession | null;
  refresher: Refresher;
  online: boolean;
  reloading: boolean;
} = { session: null, refresher: null, online: true, reloading: false };

jest.mock("@munib-tracker/api-client", () => ({
  ...jest.requireActual("@munib-tracker/api-client"),
  setTokenRefresher: (fn: Refresher) => {
    mockState.refresher = fn;
  },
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
  deleteAccount: jest.fn(),
  getCurrentUser: jest.fn(),
  linkAccount: jest.fn(),
  logout: jest.fn(),
  refreshSession: jest.fn(),
  requestGuestSession: jest.fn(),
  resetAppData: jest.fn(),
  webCookieSessionWorks: jest.fn(),
  WEB_COOKIE_SESSION_TOKEN: "cookie",
}));

jest.mock("@/features/reviews/lib/reviewEngagementBridge", () => ({
  recordReviewErrorMarker: jest.fn(),
}));
jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => mockState.online }));
jest.mock("@/lib/auth/auth-session-bootstrap", () => ({}));
jest.mock("@/lib/cloud-api-reload-gate", () => ({
  isAppReloadInProgress: () => mockState.reloading,
}));
jest.mock("@/lib/report-oss-content-download-failure", () => ({
  flushPendingOssContentFailures: jest.fn(),
}));
jest.mock("@/sync/sync-engine", () => ({ runSync: jest.fn(), rememberServerReset: jest.fn() }));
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
// D47 device handoff is covered by auth-provider.handoff.test.tsx; here every
// session already owns the local data.
jest.mock("@/lib/auth/local-data-owner", () => ({
  reconcileLocalDataOwner: jest.fn(async () => "kept"),
  releaseLocalDataOwner: jest.fn(async () => undefined),
  hasPendingHandoffNotice: jest.fn(async () => false),
  acknowledgeHandoffNotice: jest.fn(async () => undefined),
}));

const api = jest.requireMock("@/api/endpoints") as Record<string, jest.Mock>;
const { SessionStore, SessionPersistError } = jest.requireMock("@/auth/session-store") as {
  SessionStore: Record<"get" | "set" | "clear" | "getDeviceId", jest.Mock>;
  SessionPersistError: new () => Error;
};
const { runSync } = jest.requireMock("@/sync/sync-engine") as { runSync: jest.Mock };
const { unregisterPushTokenWithApi } = jest.requireMock(
  "@/lib/notifications/register-push-token",
) as { unregisterPushTokenWithApi: jest.Mock };
const { removeServerInAppNotifications } = jest.requireMock(
  "@/lib/in-app-notifications/storage",
) as { removeServerInAppNotifications: jest.Mock };
const { recordReviewErrorMarker } = jest.requireMock(
  "@/features/reviews/lib/reviewEngagementBridge",
) as { recordReviewErrorMarker: jest.Mock };
const { flushPendingOssContentFailures } = jest.requireMock(
  "@/lib/report-oss-content-download-failure",
) as { flushPendingOssContentFailures: jest.Mock };

const guest = buildGuestSession();
const user = buildStoredSession();
const profile = buildAuthUser();
const guestDto = (accessToken: string) =>
  buildAuthSessionDto({ accessToken, refreshToken: "refresh-guest", accountType: "guest" });
const revoked = () => new ApiError("revoked", 401);
const deleteBody = { reasons: [], confirm: true } as never;

let appState: ReturnType<typeof captureAppStateListener>;

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

/** Lets fire-and-forget work (`void syncNow()`) settle inside act. */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
}

/** Runs an auth action inside act, settles follow-up work and returns its result. */
async function perform<T>(action: () => Promise<T>): Promise<T> {
  let value!: T;
  await act(async () => {
    value = await action();
  });
  await flush();
  return value;
}

/**
 * Renders the provider with `stored` as the persisted session (`null` = nothing
 * stored) and waits for boot. `guestFails` makes the boot guest request fail.
 */
async function setup({
  stored = null,
  guestFails = false,
}: {
  stored?: StoredSession | null;
  guestFails?: boolean;
} = {}) {
  mockState.session = stored;
  if (guestFails) api.requestGuestSession.mockRejectedValueOnce(new Error("offline"));
  const utils = await renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(utils.result.current.isReady).toBe(true));
  await flush();
  return utils;
}

/** Renders without waiting for boot, so a test can unmount while boot is pending. */
async function setupPending() {
  return renderHook(() => useAuth(), { wrapper });
}

const refreshToken = () => perform(async () => (await mockState.refresher?.()) ?? null);

function AuthThrower() {
  useAuth();
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockState, { session: null, refresher: null, online: true, reloading: false });
  appState = captureAppStateListener();
  __resetTrackingChangesForTests();
  api.requestGuestSession.mockResolvedValue(guestDto("access-guest"));
  api.getCurrentUser.mockResolvedValue(profile);
  api.refreshSession.mockImplementation(async (token: string) =>
    token === "refresh-guest"
      ? guestDto("access-guest-2")
      : buildAuthSessionDto({ accessToken: "access-user-2" }),
  );
  for (const fn of ["linkAccount", "completeOAuth", "authGoogle", "authGoogleOauth"]) {
    api[fn].mockResolvedValue(buildAuthSessionDto());
  }
  for (const fn of ["authApple", "authAppleOauth"]) {
    api[fn].mockResolvedValue(buildAuthSessionDto({ provider: "apple" }));
  }
  for (const fn of ["deleteAccount", "logout", "resetAppData"]) {
    api[fn].mockResolvedValue(undefined);
  }
  runSync.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("guestRetryDelayMs", () => {
  it.each([
    [0, null, 0],
    [1, "network", GUEST_RETRY_BACKOFF_MS[0]],
    [2, "server", GUEST_RETRY_BACKOFF_MS[1]],
    [99, "offline", GUEST_RETRY_BACKOFF_MS[GUEST_RETRY_BACKOFF_MS.length - 1]],
    // A 429 always waits out the cooldown, even after the first failure.
    [1, "rateLimited", GUEST_RATE_LIMIT_COOLDOWN_MS],
    [99, "rateLimited", Math.max(GUEST_RETRY_BACKOFF_MS[3], GUEST_RATE_LIMIT_COOLDOWN_MS)],
  ] as const)("%i failure(s), last %s → %i ms", (failures, error, expected) => {
    expect(guestRetryDelayMs(failures, error)).toBe(expected);
  });
});

describe("AuthProvider boot", () => {
  it("creates a guest session from the device id when nothing is stored", async () => {
    const { result } = await setup();
    expect(api.requestGuestSession).toHaveBeenCalledWith("device-1");
    expect(result.current).toMatchObject({ isGuest: true, isAuthenticated: false, user: null });
  });

  it("flushes queued OSS content failure reports once a token exists", async () => {
    await setup();
    expect(flushPendingOssContentFailures).toHaveBeenCalled();
  });

  it("stays signed out (local-only) when the guest request fails", async () => {
    const { result } = await setup({ guestFails: true });
    expect(result.current.session).toBeNull();
    expect(flushPendingOssContentFailures).not.toHaveBeenCalled();
  });

  it("resumes a stored guest session without fetching a profile", async () => {
    const { result } = await setup({ stored: guest });
    expect(result.current.session).toEqual(guest);
    expect(api.getCurrentUser).not.toHaveBeenCalled();
  });

  it("resumes a stored user session with its profile", async () => {
    const { result } = await setup({ stored: user });
    expect(result.current).toMatchObject({ isAuthenticated: true, user: profile });
  });

  it("syncs a resumed user session", async () => {
    await setup({ stored: user });
    expect(runSync).toHaveBeenCalledWith(user);
  });

  it.each([
    ["signs in as a new guest", "access-guest"],
    ["stays local-only when the guest request fails", null],
  ])("when the profile fetch revoked the session, %s", async (_label, expectedToken) => {
    api.getCurrentUser.mockImplementation(async () => {
      mockState.session = null;
      throw revoked();
    });
    if (expectedToken === null) api.requestGuestSession.mockRejectedValue(new Error("offline"));
    const { result } = await setup({ stored: user });
    await waitFor(() => expect(result.current.session?.accessToken ?? null).toBe(expectedToken));
    expect(runSync).not.toHaveBeenCalled();
  });

  it("mirrors a downgrade to guest without requesting another guest session", async () => {
    api.getCurrentUser.mockImplementation(async () => {
      mockState.session = guest;
      throw new Error("boom");
    });
    const { result } = await setup({ stored: user });
    expect(result.current.session).toEqual(guest);
    expect(api.requestGuestSession).not.toHaveBeenCalled();
  });

  it.each([401, 403])("force-logs out a user session rejected with %i", async (status) => {
    api.getCurrentUser.mockRejectedValue(new ApiError("denied", status));
    const { result } = await setup({ stored: user });
    await waitFor(() => expect(result.current.isGuest).toBe(true));
    expect(api.logout).toHaveBeenCalledWith("access-user");
  });

  it("keeps the stored user session on a 5xx profile error", async () => {
    api.getCurrentUser.mockRejectedValue(new ApiError("server", 500));
    const { result } = await setup({ stored: user });
    expect(result.current).toMatchObject({ isAuthenticated: true, user: null });
  });

  it("does not become ready after unmounting mid-boot", async () => {
    const pending = deferred<StoredSession | null>();
    SessionStore.get.mockImplementationOnce(() => pending.promise);
    const { result, unmount } = await setupPending();
    await unmount();
    await act(async () => pending.resolve(guest));
    await flush();
    expect(result.current.isReady).toBe(false);
  });

  it.each([
    ["resolves", (d: ReturnType<typeof deferred<typeof profile>>) => d.resolve(profile), user],
    ["fails", (d: ReturnType<typeof deferred<typeof profile>>) => d.reject(new Error("x")), user],
    [
      "fails after revocation",
      (d: ReturnType<typeof deferred<typeof profile>>) => d.reject(new Error("x")),
      null,
    ],
  ])("ignores a profile fetch that %s after unmount", async (_label, settle, remaining) => {
    mockState.session = user;
    const pending = deferred<typeof profile>();
    api.getCurrentUser.mockImplementationOnce(() => pending.promise);
    const { result, unmount } = await setupPending();
    await flush();
    await unmount();
    mockState.session = remaining;
    await act(async () => settle(pending));
    await flush();
    expect(result.current.user).toBeNull();
  });

  it("unregisters the token refresher on unmount", async () => {
    const { unmount } = await setup();
    await unmount();
    expect(mockState.refresher).toBeNull();
  });
});

describe("useAuth", () => {
  it("throws outside the provider", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(render(<AuthThrower />)).rejects.toThrow(
      "useAuth must be used within an AuthProvider",
    );
    spy.mockRestore();
  });
});

describe("token refresher", () => {
  it("rotates tokens and returns the new access token", async () => {
    const { result } = await setup({ stored: user });
    expect(await refreshToken()).toBe("access-user-2");
    expect(api.refreshSession).toHaveBeenCalledWith("refresh-user");
    expect(result.current.session?.accessToken).toBe("access-user-2");
  });

  it("returns the cookie marker for cookie sessions", async () => {
    await setup({ stored: user });
    api.refreshSession.mockResolvedValueOnce(buildAuthSessionDto({ accessToken: "cookie" }));
    expect(await refreshToken()).toBe("cookie");
  });

  it("returns null when there is no session", async () => {
    await setup({ guestFails: true });
    expect(await refreshToken()).toBeNull();
    expect(api.refreshSession).not.toHaveBeenCalled();
  });

  it("returns the existing token when the session has no refresh token", async () => {
    await setup({ stored: buildStoredSession({ refreshToken: "" }) });
    expect(await refreshToken()).toBe("access-user");
    expect(api.refreshSession).not.toHaveBeenCalled();
  });

  it("shares one rotation between concurrent callers", async () => {
    await setup({ stored: user });
    const pending = deferred<ReturnType<typeof buildAuthSessionDto>>();
    api.refreshSession.mockImplementationOnce(() => pending.promise);
    const tokens = await perform(async () => {
      const both = Promise.all([mockState.refresher?.(), mockState.refresher?.()]);
      pending.resolve(buildAuthSessionDto({ accessToken: "access-user-3" }));
      return both;
    });
    expect(tokens).toEqual(["access-user-3", "access-user-3"]);
    expect(api.refreshSession).toHaveBeenCalledTimes(1);
  });

  it("drops the session when rotated tokens cannot be persisted", async () => {
    const { result } = await setup({ stored: user });
    SessionStore.set.mockRejectedValueOnce(new SessionPersistError());
    expect(await refreshToken()).toBeNull();
    await waitFor(() => expect(result.current.isGuest).toBe(true));
  });

  it.each([
    [
      "persisting fails for another reason",
      () => SessionStore.set.mockRejectedValueOnce(new Error("disk")),
    ],
    [
      "the server returns 5xx",
      () => api.refreshSession.mockRejectedValueOnce(new ApiError("down", 503)),
    ],
  ])("keeps the current token when %s", async (_label, arrange) => {
    await setup({ stored: user });
    arrange();
    expect(await refreshToken()).toBe("access-user");
    expect(api.logout).not.toHaveBeenCalled();
  });

  it("signs out locally on a 401 even when every cleanup step fails", async () => {
    const { result } = await setup({ stored: user });
    api.refreshSession.mockRejectedValueOnce(revoked());
    api.logout.mockRejectedValueOnce(new Error("logout"));
    api.requestGuestSession.mockRejectedValueOnce(new Error("offline"));
    expect(await refreshToken()).toBeNull();
    expect(result.current).toMatchObject({ session: null, user: null });
  });
});

describe("signOut", () => {
  it("returns to a guest session", async () => {
    const { result } = await setup({ stored: user });
    await perform(() => result.current.signOut());
    expect(result.current).toMatchObject({ isGuest: true, user: null });
  });

  it("unregisters this device's push token before the session is revoked", async () => {
    const { result } = await setup({ stored: user });
    unregisterPushTokenWithApi.mockClear();
    await perform(() => result.current.signOut());
    expect(unregisterPushTokenWithApi).toHaveBeenCalledWith(user.accessToken);
    expect(unregisterPushTokenWithApi.mock.invocationCallOrder[0]).toBeLessThan(
      api.logout.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("drops the signed-out account's server inbox rows from this device", async () => {
    const { result } = await setup({ stored: user });
    removeServerInAppNotifications.mockClear();
    await perform(() => result.current.signOut());
    expect(removeServerInAppNotifications).toHaveBeenCalledTimes(1);
  });

  it("ignores an overlapping sign-out", async () => {
    const { result } = await setup({ stored: user });
    await perform(() => Promise.all([result.current.signOut(), result.current.signOut()]));
    expect(api.logout).toHaveBeenCalledTimes(1);
  });

  it("skips the server logout when nothing is stored", async () => {
    const { result } = await setup({ guestFails: true });
    await perform(() => result.current.signOut());
    expect(api.logout).not.toHaveBeenCalled();
  });
});

describe("syncNow", () => {
  it.each([
    ["for guests", guest, false],
    ["while the app reloads", user, true],
  ])("skips %s", async (_label, session, reloading) => {
    const { result } = await setup({ stored: guest });
    mockState.session = session;
    mockState.reloading = reloading;
    expect(await perform(() => result.current.syncNow())).toBe("skipped");
    expect(runSync).not.toHaveBeenCalled();
  });

  it("reports isSyncing and skips an overlapping call", async () => {
    const { result } = await setup({ stored: guest });
    mockState.session = user;
    const pending = deferred<void>();
    runSync.mockImplementationOnce(() => pending.promise);
    let first!: Promise<string>;
    await act(async () => {
      first = result.current.syncNow();
    });
    expect(result.current.isSyncing).toBe(true);
    expect(await perform(() => result.current.syncNow())).toBe("skipped");
    pending.resolve();
    expect(await perform(() => first)).toBe("ok");
    expect(result.current.isSyncing).toBe(false);
  });

  it("returns error and records a review error marker when sync fails", async () => {
    const { result } = await setup({ stored: guest });
    mockState.session = user;
    runSync.mockRejectedValueOnce(new Error("offline"));
    expect(await perform(() => result.current.syncNow())).toBe("error");
    expect(recordReviewErrorMarker).toHaveBeenCalled();
  });
});

describe("background sync triggers", () => {
  async function foreground(state = "active") {
    await act(async () => appState.emit(state));
    await flush();
  }

  it("skips a foreground sync within five minutes of the last success", async () => {
    jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    await setup({ stored: user });
    await foreground();
    expect(runSync).toHaveBeenCalledTimes(1);
  });

  it("syncs on foreground once the interval has elapsed", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    await setup({ stored: user });
    now.mockReturnValue(1_000_000 + 6 * 60 * 1000);
    await foreground();
    expect(runSync).toHaveBeenCalledTimes(2);
  });

  it("ignores non-active app state changes", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    await setup({ stored: user });
    now.mockReturnValue(1_000_000 + 6 * 60 * 1000);
    await foreground("background");
    expect(runSync).toHaveBeenCalledTimes(1);
  });

  it("removes the AppState listener on unmount", async () => {
    const { unmount } = await setup();
    const subscription = appState.spy.mock.results[0]?.value as { remove: jest.Mock };
    await unmount();
    expect(subscription.remove).toHaveBeenCalled();
  });

  it("syncs when connectivity returns", async () => {
    mockState.online = false;
    const { rerender } = await setup({ stored: guest });
    mockState.session = user;
    mockState.online = true;
    await rerender({});
    await flush();
    expect(runSync).toHaveBeenCalledWith(user);
  });
});

describe("tracking change sync (zikr counts …)", () => {
  /** Records a local tracking edit, as the tracker store does after a zikr write. */
  async function recordZikr() {
    await act(async () => markTrackingChanged());
  }

  it("pushes a recorded change after a short quiet period for a signed-in user", async () => {
    await setup({ stored: user });
    expect(runSync).toHaveBeenCalledTimes(1); // boot sync
    jest.useFakeTimers();
    try {
      await recordZikr();
      await recordZikr(); // a burst of taps …
      await act(async () => {
        jest.advanceTimersByTime(3_000);
      });
      expect(runSync).toHaveBeenCalledTimes(1); // … still debouncing
      await act(async () => {
        jest.advanceTimersByTime(1_500);
      });
    } finally {
      jest.useRealTimers();
    }
    await flush();
    expect(runSync).toHaveBeenCalledTimes(2); // … becomes one sync
    expect(runSync).toHaveBeenLastCalledWith(user);
  });

  it("flushes unsynced changes when the app goes to the background", async () => {
    await setup({ stored: user });
    await recordZikr();
    await act(async () => appState.emit("background"));
    await flush();
    expect(runSync).toHaveBeenCalledTimes(2);
  });

  it("does not sync again on background when a sync already covered the change", async () => {
    const { result } = await setup({ stored: user });
    await recordZikr();
    await perform(() => result.current.syncNow());
    expect(runSync).toHaveBeenCalledTimes(2);
    await act(async () => appState.emit("background"));
    await flush();
    expect(runSync).toHaveBeenCalledTimes(2);
  });

  describe("while another sync is mid-flight", () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ["setImmediate"] }));
    afterEach(() => jest.useRealTimers());

    /** A manual sync whose push stays pending until `release`. */
    async function holdManualSync(result: { current: ReturnType<typeof useAuth> }) {
      const held = deferred<void>();
      runSync.mockReturnValueOnce(held.promise);
      let manual!: Promise<unknown>;
      await act(async () => {
        manual = result.current.syncNow();
      });
      return async () => {
        await act(async () => {
          held.resolve();
          await manual;
        });
      };
    }

    const waitDebounce = () =>
      act(async () => {
        jest.advanceTimersByTime(4_000);
      });

    it("retries the push once the other sync has finished", async () => {
      const { result } = await setup({ stored: user });
      const release = await holdManualSync(result);
      await recordZikr();
      // The flush finds the manual sync running (it may have read before this edit).
      await act(async () => appState.emit("background"));
      await flush();
      expect(runSync).toHaveBeenCalledTimes(2); // boot + the held manual sync

      await release();
      await waitDebounce();
      await flush();
      expect(runSync).toHaveBeenCalledTimes(3);
    });

    it("stops retrying after repeated skips (foreground / reconnect syncs cover it)", async () => {
      const { result } = await setup({ stored: user });
      const release = await holdManualSync(result);
      await recordZikr();
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await waitDebounce();
        await flush();
      }

      await release();
      await waitDebounce();
      await flush();
      expect(runSync).toHaveBeenCalledTimes(2);
    });

    it("does not reschedule after the provider unmounts during a push", async () => {
      const { unmount } = await setup({ stored: user });
      const held = deferred<void>();
      runSync.mockReturnValueOnce(held.promise);
      await recordZikr();
      await act(async () => appState.emit("background"));
      expect(runSync).toHaveBeenCalledTimes(2);

      await act(async () => unmount());
      await act(async () => held.resolve());
      await waitDebounce();
      expect(runSync).toHaveBeenCalledTimes(2);
    });
  });

  it("never pushes tracking changes for guests", async () => {
    await setup({ stored: guest });
    await recordZikr();
    await act(async () => appState.emit("background"));
    await flush();
    expect(runSync).not.toHaveBeenCalled();
  });
});

describe("applySessionDto / signInWithProvider", () => {
  it("stores a user session with its profile and syncs", async () => {
    const { result } = await setup();
    await perform(() => result.current.applySessionDto(buildAuthSessionDto()));
    expect(result.current).toMatchObject({ isAuthenticated: true, user: profile });
    expect(runSync).toHaveBeenCalled();
  });

  it("tolerates a failing profile fetch", async () => {
    const { result } = await setup();
    api.getCurrentUser.mockRejectedValueOnce(new Error("offline"));
    await perform(() => result.current.applySessionDto(buildAuthSessionDto()));
    expect(result.current).toMatchObject({ isAuthenticated: true, user: null });
  });

  it("clears the user for guest sessions", async () => {
    const { result } = await setup({ stored: user });
    await perform(() => result.current.applySessionDto(guestDto("access-guest-9")));
    expect(result.current).toMatchObject({ isGuest: true, user: null });
  });

  it("signInWithProvider completes OAuth with an empty default payload", async () => {
    const { result } = await setup();
    await perform(() => result.current.signInWithProvider("facebook"));
    expect(api.completeOAuth).toHaveBeenCalledWith("facebook", {});
    expect(result.current.isAuthenticated).toBe(true);
  });
});

describe("completeSocialSession", () => {
  type Kind = "accessToken" | "identityToken" | "googleOauth" | "appleOauth";
  const fullPayload = {
    accessToken: "gat",
    identityToken: "it",
    code: "c",
    codeVerifier: "v",
    redirectUri: "r",
    displayName: "Ali",
  };

  it.each<[Kind, "google" | "apple", string, unknown]>([
    ["accessToken", "google", "authGoogle", ""],
    ["identityToken", "apple", "authApple", { identityToken: "", displayName: undefined }],
    ["googleOauth", "google", "authGoogleOauth", { code: "", redirectUri: "", codeVerifier: "" }],
    [
      "appleOauth",
      "apple",
      "authAppleOauth",
      { code: "", redirectUri: "", codeVerifier: "", displayName: undefined },
    ],
  ])(
    "signs in fresh via %s with empty defaults when signed out",
    async (kind, provider, fn, arg) => {
      const { result } = await setup({ guestFails: true });
      await perform(() => result.current.completeSocialSession(provider, kind, {}));
      expect(api[fn]).toHaveBeenCalledWith(arg);
      expect(api.linkAccount).not.toHaveBeenCalled();
    },
  );

  it.each<[Kind, "google" | "apple", string, unknown]>([
    ["accessToken", "google", "authGoogle", "gat"],
    ["identityToken", "apple", "authApple", { identityToken: "it", displayName: "Ali" }],
    [
      "googleOauth",
      "google",
      "authGoogleOauth",
      { code: "c", redirectUri: "r", codeVerifier: "v" },
    ],
  ])("forwards %s payload fields for a signed-in user", async (kind, provider, fn, arg) => {
    const { result } = await setup({ stored: user });
    await perform(() => result.current.completeSocialSession(provider, kind, fullPayload));
    expect(api[fn]).toHaveBeenCalledWith(arg);
  });

  it.each<[Kind, "google" | "apple", Record<string, unknown>]>([
    ["accessToken", "google", { accessToken: "gat" }],
    ["identityToken", "apple", { idToken: "it", displayName: "Ali" }],
    ["appleOauth", "apple", { code: "c", codeVerifier: "v", redirectUri: "r", displayName: "Ali" }],
  ])("links a guest via %s with the rotated guest token", async (kind, provider, linkPayload) => {
    const { result } = await setup({ stored: guest });
    await perform(() => result.current.completeSocialSession(provider, kind, fullPayload));
    expect(api.linkAccount).toHaveBeenCalledWith("access-guest-2", provider, linkPayload);
    expect(result.current.isAuthenticated).toBe(true);
  });

  it("falls back to idToken when linking an identityToken without one", async () => {
    const { result } = await setup({ stored: guest });
    await perform(() =>
      result.current.completeSocialSession("apple", "identityToken", { idToken: "idt" }),
    );
    expect(api.linkAccount).toHaveBeenCalledWith("access-guest-2", "apple", {
      idToken: "idt",
      displayName: undefined,
    });
  });

  it.each([409, 401])("signs in fresh when linking fails with %i", async (status) => {
    const { result } = await setup({ stored: guest });
    api.linkAccount.mockRejectedValueOnce(new ApiError("conflict", status));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "gat" }),
    );
    expect(api.authGoogle).toHaveBeenCalledWith("gat");
  });

  it.each([
    ["an ApiError 500", new ApiError("server", 500)],
    ["a network error", new Error("network")],
  ])("rethrows %s from linking", async (_label, error) => {
    const { result } = await setup({ stored: guest });
    api.linkAccount.mockRejectedValueOnce(error);
    await act(async () => {
      await expect(
        result.current.completeSocialSession("google", "accessToken", { accessToken: "gat" }),
      ).rejects.toThrow(error.message);
    });
    expect(api.authGoogle).not.toHaveBeenCalled();
  });

  it("links with a re-read guest session when the refresh drops the old one", async () => {
    const { result } = await setup({ stored: guest });
    api.refreshSession.mockRejectedValueOnce(revoked());
    api.requestGuestSession.mockResolvedValueOnce(guestDto("access-guest-new"));
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "gat" }),
    );
    expect(api.linkAccount).toHaveBeenCalledWith("access-guest-new", "google", {
      accessToken: "gat",
    });
  });

  it("signs in fresh when the refreshed session is no longer a guest", async () => {
    const { result } = await setup({ stored: guest });
    api.refreshSession.mockResolvedValueOnce(buildAuthSessionDto());
    await perform(() =>
      result.current.completeSocialSession("google", "accessToken", { accessToken: "gat" }),
    );
    expect(api.linkAccount).not.toHaveBeenCalled();
    expect(api.authGoogle).toHaveBeenCalledWith("gat");
  });
});

describe("linkProvider", () => {
  it("signs in directly when there is no session", async () => {
    api.requestGuestSession.mockRejectedValue(new Error("offline"));
    const { result } = await setup();
    await perform(() => result.current.linkProvider("facebook"));
    expect(api.completeOAuth).toHaveBeenCalledWith("facebook", {});
    expect(api.linkAccount).not.toHaveBeenCalled();
  });

  it("links the current session with a rotated token", async () => {
    const { result } = await setup({ stored: guest });
    await perform(() => result.current.linkProvider("facebook", { code: "c" }));
    expect(api.linkAccount).toHaveBeenCalledWith("access-guest-2", "facebook", { code: "c" });
    expect(result.current.isAuthenticated).toBe(true);
  });

  it("signs in instead when the identity belongs to another account", async () => {
    const { result } = await setup({ stored: guest });
    api.linkAccount.mockRejectedValueOnce(new ApiError("conflict", 409));
    await perform(() => result.current.linkProvider("facebook"));
    expect(api.completeOAuth).toHaveBeenCalledWith("facebook", {});
  });

  it.each([
    ["an ApiError 500", new ApiError("server", 500)],
    ["a network error", new Error("network")],
  ])("rethrows %s", async (_label, error) => {
    const { result } = await setup({ stored: guest });
    api.linkAccount.mockRejectedValueOnce(error);
    await act(async () => {
      await expect(result.current.linkProvider("facebook")).rejects.toThrow(error.message);
    });
    expect(api.completeOAuth).not.toHaveBeenCalled();
  });

  it("re-reads the store when refresh returns null", async () => {
    const { result } = await setup({ stored: user });
    api.refreshSession.mockRejectedValueOnce(revoked());
    await perform(() => result.current.linkProvider("facebook"));
    expect(api.linkAccount).toHaveBeenCalledWith("access-guest", "facebook", {});
  });
});

describe("deleteAccount", () => {
  it("is a no-op for guests", async () => {
    const { result } = await setup({ stored: guest });
    expect(await perform(() => result.current.deleteAccount(deleteBody))).toBe("ok");
    expect(api.deleteAccount).not.toHaveBeenCalled();
  });

  it("closes the server account with a rotated token and returns to guest", async () => {
    const { result } = await setup({ stored: user });
    expect(await perform(() => result.current.deleteAccount(deleteBody))).toBe("ok");
    expect(api.deleteAccount).toHaveBeenCalledWith("access-user-2", deleteBody);
    expect(result.current.isGuest).toBe(true);
  });

  it("returns error and keeps the session when the server request fails", async () => {
    const { result } = await setup({ stored: user });
    api.deleteAccount.mockRejectedValueOnce(new Error("offline"));
    expect(await perform(() => result.current.deleteAccount(deleteBody))).toBe("error");
    expect(result.current.isAuthenticated).toBe(true);
  });

  it("uses the stored token when refresh returns null", async () => {
    const { result } = await setup({ stored: user });
    api.refreshSession.mockRejectedValueOnce(revoked());
    await perform(() => result.current.deleteAccount(deleteBody));
    expect(api.deleteAccount).toHaveBeenCalledWith("access-user", deleteBody);
  });
});

describe("resetAppData", () => {
  it("is a no-op for guests", async () => {
    const { result } = await setup({ stored: guest });
    expect(await perform(() => result.current.resetAppData())).toBe("ok");
    expect(api.resetAppData).not.toHaveBeenCalled();
  });

  it("resets cloud data with a rotated token", async () => {
    const { result } = await setup({ stored: user });
    expect(await perform(() => result.current.resetAppData())).toBe("ok");
    expect(api.resetAppData).toHaveBeenCalledWith("access-user-2");
    expect(result.current.isSyncing).toBe(false);
  });

  it("remembers the server's reset time so the next pull doesn't wipe again", async () => {
    const { rememberServerReset } = jest.requireMock("@/sync/sync-engine");
    const { result } = await setup({ stored: user });
    api.resetAppData.mockResolvedValueOnce({ resetAt: "2026-12-21T10:00:00.000Z" });
    expect(await perform(() => result.current.resetAppData())).toBe("ok");
    expect(rememberServerReset).toHaveBeenCalledWith(
      expect.any(String),
      "2026-12-21T10:00:00.000Z",
    );
  });

  it("uses the stored token when refresh returns null", async () => {
    const { result } = await setup({ stored: user });
    api.refreshSession.mockRejectedValueOnce(revoked());
    await perform(() => result.current.resetAppData());
    expect(api.resetAppData).toHaveBeenCalledWith("access-user");
  });

  it("returns error when the server cannot confirm the reset", async () => {
    const { result } = await setup({ stored: user });
    api.resetAppData.mockRejectedValueOnce(new Error("offline"));
    expect(await perform(() => result.current.resetAppData())).toBe("error");
  });

  it("refuses while a sync is running", async () => {
    const { result } = await setup({ stored: user });
    const pending = deferred<void>();
    runSync.mockImplementationOnce(() => pending.promise);
    let sync!: Promise<string>;
    await act(async () => {
      sync = result.current.syncNow();
    });
    expect(await perform(() => result.current.resetAppData())).toBe("error");
    pending.resolve();
    await perform(() => sync);
    expect(api.resetAppData).not.toHaveBeenCalled();
  });
});

describe("ensureSession (guest retry)", () => {
  async function foreground() {
    await act(async () => appState.emit("active"));
    await flush();
  }

  it("reports a network error when the boot guest request fails while online", async () => {
    const { result } = await setup({ guestFails: true });
    expect(result.current).toMatchObject({ sessionStatus: "error", sessionError: "network" });
  });

  it("reports offline when the boot guest request fails without a connection", async () => {
    mockState.online = false;
    const { result } = await setup({ guestFails: true });
    expect(result.current.sessionError).toBe("offline");
  });

  it("reports a server error for an API failure", async () => {
    api.requestGuestSession.mockRejectedValueOnce(new ApiError("boom", 503));
    const { result } = await setup();
    expect(result.current.sessionError).toBe("server");
  });

  it("reports a network error for apiFetch's wrapped transport failure (status 0)", async () => {
    api.requestGuestSession.mockRejectedValueOnce(
      new ApiError("Network request failed", 0, undefined, { kind: "network" }),
    );
    const { result } = await setup();
    expect(result.current.sessionError).toBe("network");
  });

  it("retries on foreground once the backoff has elapsed", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { result } = await setup({ guestFails: true });
    expect(api.requestGuestSession).toHaveBeenCalledTimes(1);

    // Inside the first backoff step: no request.
    now.mockReturnValue(1_000_000 + 5_000);
    await foreground();
    expect(api.requestGuestSession).toHaveBeenCalledTimes(1);
    expect(result.current.sessionStatus).toBe("error");

    now.mockReturnValue(1_000_000 + 20_000);
    await foreground();
    expect(api.requestGuestSession).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({
      isGuest: true,
      sessionStatus: "idle",
      sessionError: null,
    });
  });

  it("retries when connectivity returns", async () => {
    mockState.online = false;
    const { result, rerender } = await setup({ guestFails: true });
    mockState.online = true;
    await rerender({});
    await flush();
    expect(api.requestGuestSession).toHaveBeenCalledTimes(2);
    expect(result.current.isGuest).toBe(true);
  });

  it("Try again (force) skips the backoff and creates the session", async () => {
    jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { result } = await setup({ guestFails: true });
    const ok = await perform(() => result.current.ensureSession({ force: true }));
    expect(ok).toBe(true);
    expect(result.current.isGuest).toBe(true);
  });

  it("is single-flight", async () => {
    const { result } = await setup({ guestFails: true });
    const pending = deferred<ReturnType<typeof guestDto>>();
    api.requestGuestSession.mockReturnValueOnce(pending.promise);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      first = result.current.ensureSession({ force: true });
      second = result.current.ensureSession({ force: true });
    });
    expect(result.current.sessionStatus).toBe("connecting");
    await act(async () => pending.resolve(guestDto("access-guest")));
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(api.requestGuestSession).toHaveBeenCalledTimes(2); // boot + one retry
  });

  it("respects a 429 even for Try again until the cooldown passes", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    api.requestGuestSession.mockRejectedValueOnce(new ApiError("Too many", 429));
    const { result } = await setup();
    expect(result.current.sessionError).toBe("rateLimited");

    now.mockReturnValue(1_000_000 + 60_000);
    expect(await perform(() => result.current.ensureSession({ force: true }))).toBe(false);
    expect(api.requestGuestSession).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + 11 * 60_000);
    expect(await perform(() => result.current.ensureSession({ force: true }))).toBe(true);
    expect(api.requestGuestSession).toHaveBeenCalledTimes(2);
  });

  it("resolves true without a request when a session already exists", async () => {
    const { result } = await setup({ stored: guest });
    expect(await perform(() => result.current.ensureSession())).toBe(true);
    expect(api.requestGuestSession).not.toHaveBeenCalled();
  });
});

describe("web guest sessions live in HttpOnly cookies", () => {
  usePlatform({ OS: "web" });

  const cookieGuestDto = () =>
    buildAuthSessionDto({
      accessToken: "cookie",
      refreshToken: "cookie",
      accountType: "guest",
      userId: "g1",
      provider: undefined,
    });
  /** Every session the store was asked to keep, in order. */
  const persisted = () => SessionStore.set.mock.calls.map(([session]) => session as StoredSession);

  beforeEach(() => {
    api.requestGuestSession.mockResolvedValue(cookieGuestDto());
    api.webCookieSessionWorks.mockResolvedValue(true);
    api.refreshSession.mockResolvedValue(cookieGuestDto());
  });

  it("boots a guest as a cookie session: no token is ever handed to the store", async () => {
    const { result } = await setup();

    expect(api.requestGuestSession).toHaveBeenCalledWith("device-1");
    expect(api.webCookieSessionWorks).toHaveBeenCalledTimes(1);
    expect(persisted()).toEqual([
      expect.objectContaining({ accessToken: "cookie", refreshToken: "cookie", userId: "g1" }),
    ]);
    expect(result.current.session).toMatchObject({ accessToken: "cookie", accountType: "guest" });
    expect(result.current.isGuest).toBe(true);
  });

  it("trades tokens for cookies when the API still answers with tokens in the body", async () => {
    api.requestGuestSession.mockResolvedValue(guestDto("access-guest"));
    await setup();

    expect(api.refreshSession).toHaveBeenCalledWith("refresh-guest");
    for (const session of persisted()) {
      expect(session.accessToken).toBe("cookie");
      expect(session.refreshToken).toBe("cookie");
    }
    expect(mockState.session).toMatchObject({ accessToken: "cookie", accountType: "guest" });
  });

  it("falls back to a token session when the browser does not send the cookies back", async () => {
    api.webCookieSessionWorks.mockResolvedValue(false);
    api.requestGuestSession
      .mockResolvedValueOnce(cookieGuestDto())
      .mockResolvedValueOnce(guestDto("access-guest"));
    const { result } = await setup();

    expect(api.requestGuestSession).toHaveBeenLastCalledWith("device-1", { cookieSession: false });
    expect(result.current.session).toMatchObject({ accessToken: "access-guest" });
  });

  it("keeps the cookie session when the check cannot reach the server", async () => {
    api.webCookieSessionWorks.mockRejectedValue(new ApiError("offline", 0));
    const { result } = await setup();
    expect(api.requestGuestSession).toHaveBeenCalledTimes(1);
    expect(result.current.session).toMatchObject({ accessToken: "cookie" });
  });

  describe("migration of a guest token left in storage by an older web build", () => {
    it("exchanges it once for cookies on the next load and keeps the same account", async () => {
      const { result } = await setup({ stored: guest });

      expect(api.refreshSession).toHaveBeenCalledTimes(1);
      expect(api.refreshSession).toHaveBeenCalledWith(guest.refreshToken);
      // Resumed in place: no new guest was created.
      expect(api.requestGuestSession).not.toHaveBeenCalled();
      expect(mockState.session).toEqual(
        expect.objectContaining({ accessToken: "cookie", refreshToken: "cookie", userId: "g1" }),
      );
      expect(persisted().some((session) => session.accessToken !== "cookie")).toBe(false);
      expect(result.current.session).toMatchObject({ accessToken: "cookie", userId: "g1" });
    });

    it("falls back to resuming the guest by device id when the exchange is rejected", async () => {
      api.refreshSession.mockRejectedValue(revoked());
      const { result } = await setup({ stored: guest });

      // The dead token is gone and the device id brought the same guest back.
      expect(SessionStore.clear).toHaveBeenCalled();
      expect(api.requestGuestSession).toHaveBeenCalledWith("device-1");
      expect(result.current.session).toMatchObject({ accessToken: "cookie", userId: "g1" });
      expect(persisted().some((session) => session.accessToken !== "cookie")).toBe(false);
    });

    it("keeps the session for this page load when offline, and exchanges it later", async () => {
      api.refreshSession.mockRejectedValueOnce(new ApiError("offline", 0));
      const { result } = await setup({ stored: guest });
      expect(result.current.session).toMatchObject({ userId: "g1", accountType: "guest" });
      expect(api.requestGuestSession).not.toHaveBeenCalled();

      await refreshToken();
      expect(mockState.session).toMatchObject({ accessToken: "cookie", userId: "g1" });
    });

    it("leaves an existing cookie session alone", async () => {
      await setup({ stored: { ...guest, accessToken: "cookie", refreshToken: "cookie" } });
      expect(api.refreshSession).not.toHaveBeenCalled();
      expect(api.requestGuestSession).not.toHaveBeenCalled();
    });
  });
});

describe("native guest sessions are unaffected by the web cookie path", () => {
  it("keeps the token session and never probes cookies or refreshes at boot", async () => {
    const { result } = await setup();
    expect(api.requestGuestSession).toHaveBeenCalledWith("device-1");
    expect(api.webCookieSessionWorks).not.toHaveBeenCalled();
    expect(api.refreshSession).not.toHaveBeenCalled();
    expect(result.current.session).toMatchObject({ accessToken: "access-guest" });
  });

  it("does not run the web migration for a stored token session", async () => {
    await setup({ stored: guest });
    expect(api.refreshSession).not.toHaveBeenCalled();
  });
});

describe("crawlers and automated browsers get no guest account", () => {
  usePlatform({ OS: "web" });

  it.each<[string, BrowserOptions]>([
    ["a crawler user agent", { userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1)" }],
    ["a headless browser", { userAgent: "Mozilla/5.0 HeadlessChrome/131.0.0.0 Safari/537.36" }],
    ["browser automation (navigator.webdriver)", { navigator: { webdriver: true } }],
  ])("boots local-only for %s", async (_label, browser) => {
    const restore = installBrowser(browser);
    const { result } = await setup().finally(restore);
    expect(api.requestGuestSession).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();
    expect(result.current.sessionStatus).toBe("idle");
  });

  it("still creates a guest session for a person's browser", async () => {
    const restore = installBrowser({ userAgent: DESKTOP_CHROME_UA });
    await setup().finally(restore);
    expect(api.requestGuestSession).toHaveBeenCalledWith("device-1");
  });
});
