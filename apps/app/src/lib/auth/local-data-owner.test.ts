import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { writeJSON } from "@/db/store";
import {
  __resetLocalDataOwnerQueueForTests,
  acknowledgeHandoffNotice,
  hasPendingHandoffNotice,
  LOCAL_DATA_OWNER_KEY,
  localDataBelongsTo,
  readLocalDataOwner,
  reconcileLocalDataOwner,
  releaseLocalDataOwner,
} from "@/lib/auth/local-data-owner";
import { deferred } from "@/test-support/async";
import { buildGuestSession, buildStoredSession } from "@/test-support/fixtures/auth";

const guestG = buildGuestSession({ userId: "g1" });
const guestG2 = buildGuestSession({ userId: "g2" });
const accountA = buildStoredSession({ userId: "a1" });
const accountB = buildStoredSession({ userId: "b1" });
const upgradedG = buildStoredSession({ userId: "g1" });

const wipe = jest.fn(async () => undefined);

async function seedOwner(value: unknown) {
  await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, JSON.stringify(value));
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetLocalDataOwnerQueueForTests();
  wipe.mockReset();
  wipe.mockResolvedValue(undefined);
});

describe("reconcileLocalDataOwner", () => {
  it("claims a fresh install for the first guest session", async () => {
    expect(await reconcileLocalDataOwner(guestG, wipe)).toBe("claimed");
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "g1", kind: "guest" });
    expect(wipe).not.toHaveBeenCalled();
  });

  it("keeps guest data when that guest links a provider (same user id)", async () => {
    await reconcileLocalDataOwner(guestG, wipe);

    expect(await reconcileLocalDataOwner(upgradedG, wipe)).toBe("kept");
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "g1", kind: "user" });
    expect(wipe).not.toHaveBeenCalled();
  });

  it("keeps the data when the same account signs out and back in", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });

    // Signed out → a new guest session: the account's data stays parked under it.
    expect(await reconcileLocalDataOwner(guestG2, wipe)).toBe("kept");
    expect(await reconcileLocalDataOwner(accountA, wipe)).toBe("kept");
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
    expect(wipe).not.toHaveBeenCalled();
  });

  it("wipes account A's data before account B takes the device", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    const order: string[] = [];
    wipe.mockImplementation(async () => {
      order.push(`wipe (owner ${(await readLocalDataOwner())?.userId})`);
    });

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    // The owner still named A while the wipe ran; it moved to B only afterwards.
    expect(order).toEqual(["wipe (owner a1)"]);
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "b1", kind: "user", notice: true });
  });

  it("wipes guest data when the guest signs in to an existing, different account", async () => {
    await reconcileLocalDataOwner(guestG, wipe);

    // `/auth/link` answered with the existing account's session (another user id).
    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it("lets guest-only data follow a new guest id on the same device", async () => {
    await reconcileLocalDataOwner(guestG, wipe);

    expect(await reconcileLocalDataOwner(guestG2, wipe)).toBe("claimed");
    expect(await reconcileLocalDataOwner(buildStoredSession({ userId: "g2" }), wipe)).toBe("kept");
    expect(wipe).not.toHaveBeenCalled();
  });

  it("never wipes for a guest session", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    expect(await reconcileLocalDataOwner(guestG, wipe)).toBe("kept");
    expect(wipe).not.toHaveBeenCalled();
  });

  it("repeats an interrupted handoff wipe on the next attempt (crash safety)", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    wipe.mockRejectedValueOnce(new Error("app killed mid-wipe"));

    await expect(reconcileLocalDataOwner(accountB, wipe)).rejects.toThrow("app killed");
    // Nothing moved: the next launch still sees A's data as not B's.
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
    expect(await localDataBelongsTo(accountB)).toBe(false);

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(2);
    expect(await localDataBelongsTo(accountB)).toBe(true);
  });

  it("adopts the account from the sync cursors on an install from before the marker", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: "a1",
      lastSyncedAt: "2026-11-01T00:00:00Z",
    });

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it("adopts the current session on an install that never synced", async () => {
    expect(await reconcileLocalDataOwner(accountA, wipe)).toBe("claimed");
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
    expect(wipe).not.toHaveBeenCalled();
  });

  it("treats an unreadable marker like a missing one", async () => {
    await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, "{not json");
    expect(await reconcileLocalDataOwner(guestG, wipe)).toBe("claimed");
  });

  it("after account deletion the next guest owns the device and keeps it on first sign-up", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    await releaseLocalDataOwner();

    expect(await reconcileLocalDataOwner(guestG, wipe)).toBe("claimed");
    expect(await reconcileLocalDataOwner(upgradedG, wipe)).toBe("kept");
    expect(wipe).not.toHaveBeenCalled();
  });

  it("is not affected by a full local wipe (the marker lives outside DB_KEYS)", () => {
    expect(LOCAL_DATA_OWNER_KEY.startsWith("@munib-tracker/db")).toBe(false);
  });
});

describe("localDataBelongsTo", () => {
  it("waits for a handoff in flight before answering", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    const gate = deferred<void>();
    wipe.mockImplementation(() => gate.promise);

    const handoff = reconcileLocalDataOwner(accountB, wipe);
    const check = localDataBelongsTo(accountB);
    gate.resolve();

    await handoff;
    expect(await check).toBe(true);
  });

  it("applies the legacy rule without writing when there is no marker", async () => {
    expect(await localDataBelongsTo(accountA)).toBe(true);
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "a1" });
    expect(await localDataBelongsTo(accountB)).toBe(false);
    expect(await AsyncStorage.getItem(LOCAL_DATA_OWNER_KEY)).toBeNull();
  });
});

describe("handoff notice", () => {
  it("is pending after a handoff wipe until acknowledged", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    await reconcileLocalDataOwner(accountB, wipe);

    expect(await hasPendingHandoffNotice()).toBe(true);
    await acknowledgeHandoffNotice();
    expect(await hasPendingHandoffNotice()).toBe(false);
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "b1", kind: "user" });
  });
});
