import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import AsyncStorage from "@react-native-async-storage/async-storage";

import * as Endpoints from "@/api/endpoints";
import { SessionStore } from "@/auth/session-store";
import { DB_KEYS } from "@/db/keys";
import { readJSON, withKeyLock, writeJSON } from "@/db/store";
import {
  hasPendingPreferenceChanges,
  markPreferencesDirty,
} from "@/lib/sync/preferences-cloud-sync";
import {
  cancelScheduledPreferencesCloudSync,
  pushPreferencesNow,
  schedulePreferencesCloudSync,
} from "@/lib/sync/push-preferences";
import { buildGuestSession, buildStoredSession } from "@/test-support/fixtures/auth";
import { resetRemoteConfig, setRemoteSwitches } from "@/test-support/remote-config";

const prefs = {
  ...DEFAULT_USER_PREFERENCES,
  updatedAt: "2026-07-03T05:00:00.000Z",
};

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe("pushPreferencesNow", () => {
  it("does not advance lastPushedAt (avoids skipping older tracking deltas)", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      accountType: "user",
      userId: "u1",
    });
    const pushSpy = jest.spyOn(Endpoints, "syncPush").mockResolvedValue({
      accepted: 1,
      conflicts: [],
      serverTime: "2026-07-04T00:00:00.000Z",
    });
    await writeJSON(DB_KEYS.syncMetadata, {
      lastPushedAt: "2026-07-01T00:00:00.000Z",
      lastSyncedAt: "2026-07-01T00:00:00.000Z",
    });

    const ok = await pushPreferencesNow(prefs);

    expect(ok).toBe(true);
    expect(pushSpy).toHaveBeenCalledTimes(1);
    const meta = await readJSON<{ lastPushedAt?: string; lastOutcomeAt?: string }>(
      DB_KEYS.syncMetadata,
      {},
    );
    expect(meta.lastPushedAt).toBe("2026-07-01T00:00:00.000Z");
    expect(meta.lastOutcomeAt).toBeDefined();
  });

  it("never puts back cursors a sync wrote while this push was recording its outcome", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildStoredSession({ userId: "u1" }));
    jest.spyOn(Endpoints, "syncPush").mockResolvedValue({
      accepted: 1,
      conflicts: [],
      serverTime: "2026-07-04T00:00:00.000Z",
    });
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: "u1",
      lastSyncedAt: "2026-07-01T00:00:00.000Z",
    });
    // A sync holds the metadata lock and writes its new cursors.
    let release!: () => void;
    const held = withKeyLock(DB_KEYS.syncMetadata, async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await writeJSON(DB_KEYS.syncMetadata, {
        accountId: "u1",
        lastSyncedAt: "2026-07-05T00:00:00.000Z",
        lastResetAt: "2026-07-04T00:00:00.000Z",
      });
    });

    const pushing = pushPreferencesNow(prefs);
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await Promise.all([held, pushing]);

    await expect(readJSON(DB_KEYS.syncMetadata, {})).resolves.toMatchObject({
      lastSyncedAt: "2026-07-05T00:00:00.000Z",
      lastResetAt: "2026-07-04T00:00:00.000Z",
      lastOutcomeAt: expect.any(String),
    });
  });

  it("skips guests", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      accountType: "guest",
      userId: "g1",
    });
    const pushSpy = jest.spyOn(Endpoints, "syncPush");

    expect(await pushPreferencesNow(prefs)).toBe(false);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it("never pushes another account's preferences (D47 device handoff)", async () => {
    // The device's data still belongs to a1 (the handoff wipe hasn't run yet).
    await AsyncStorage.setItem(
      "munib.localDataOwner",
      JSON.stringify({ v: 1, userId: "a1", kind: "user" }),
    );
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildStoredSession({ userId: "b1" }));
    const pushSpy = jest.spyOn(Endpoints, "syncPush");

    expect(await pushPreferencesNow(prefs)).toBe(false);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it("holds the push while ops have paused uploads (D85)", async () => {
    setRemoteSwitches({ cloud_sync_upload: false });
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildStoredSession({ userId: "u1" }));
    const pushSpy = jest.spyOn(Endpoints, "syncPush");

    expect(await pushPreferencesNow(prefs)).toBe(false);
    expect(pushSpy).not.toHaveBeenCalled();
    resetRemoteConfig();
  });
});

describe("schedulePreferencesCloudSync", () => {
  let pushSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    markPreferencesDirty();
    pushSpy = jest.spyOn(Endpoints, "syncPush").mockResolvedValue({
      accepted: 1,
      conflicts: [],
      serverTime: "2026-07-04T00:00:00.000Z",
    });
  });
  afterEach(() => {
    cancelScheduledPreferencesCloudSync();
    jest.useRealTimers();
  });

  it("debounces bursts into one push and clears the dirty flag", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildStoredSession());
    schedulePreferencesCloudSync(prefs);
    schedulePreferencesCloudSync({ ...prefs, updatedAt: undefined } as never);
    await jest.advanceTimersByTimeAsync(400);
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy.mock.calls[0][1][0]).toMatchObject({
      entity: "preferences",
      updatedAt: expect.any(String),
    });
    expect(hasPendingPreferenceChanges()).toBe(false);
  });

  it("keeps changes pending for guests", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildGuestSession());
    schedulePreferencesCloudSync(prefs);
    await jest.advanceTimersByTimeAsync(400);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(hasPendingPreferenceChanges()).toBe(true);
  });

  it("swallows push failures", async () => {
    jest.spyOn(SessionStore, "get").mockResolvedValue(buildStoredSession());
    pushSpy.mockRejectedValueOnce(new Error("offline"));
    schedulePreferencesCloudSync(prefs);
    await jest.advanceTimersByTimeAsync(400);
    expect(hasPendingPreferenceChanges()).toBe(true);
  });

  it("can be cancelled before it fires", async () => {
    schedulePreferencesCloudSync(prefs);
    cancelScheduledPreferencesCloudSync();
    cancelScheduledPreferencesCloudSync();
    await jest.advanceTimersByTimeAsync(400);
    expect(pushSpy).not.toHaveBeenCalled();
  });
});
