import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { writeJSON } from "@/db/store";
import {
  __resetLocalDataOwnerQueueForTests,
  acknowledgeHandoffNotice,
  LOCAL_DATA_OWNER_KEY,
  localDataBelongsTo,
  readLocalDataOwner,
  reconcileLocalDataOwner,
  releaseLocalDataOwner,
} from "@/lib/auth/local-data-owner";
import { buildGuestSession, buildStoredSession } from "@/test-support/fixtures/auth";

/**
 * D47 device handoff (MOB-SEC-4): data never flows into an account other than
 * the one it was created under. These cover the edges of the owner marker —
 * malformed markers, a failed owner write, a released device signed straight
 * into an account, and concurrent reconciles — on top of
 * `local-data-owner.test.ts`.
 */

const guestG = buildGuestSession({ userId: "g1" });
const accountA = buildStoredSession({ userId: "a1" });
const accountB = buildStoredSession({ userId: "b1" });

const wipe = jest.fn(async () => undefined);
const setItem = jest.mocked(AsyncStorage.setItem);

async function seedOwner(value: unknown) {
  await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, JSON.stringify(value));
}

/** Makes the next owner-marker write reject, like a full disk. Other keys still write. */
function failNextOwnerWrite() {
  const original = setItem.getMockImplementation();
  setItem.mockImplementation(async (key: string, value: string) => {
    if (key === LOCAL_DATA_OWNER_KEY) {
      setItem.mockImplementation(original as never);
      throw new Error("disk full");
    }
    return original?.(key, value);
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetLocalDataOwnerQueueForTests();
  wipe.mockReset();
  wipe.mockResolvedValue(undefined);
});

describe("malformed owner markers", () => {
  it.each([
    ["JSON null", "null"],
    ["a number", "5"],
    ["a future marker version", JSON.stringify({ v: 2, userId: "a1", kind: "user" })],
    ["an empty user id", JSON.stringify({ v: 1, userId: "", kind: "user" })],
    ["a numeric user id", JSON.stringify({ v: 1, userId: 7, kind: "user" })],
    ["an unknown kind", JSON.stringify({ v: 1, userId: "a1", kind: "admin" })],
  ])("reads %s as no marker", async (_label, raw) => {
    await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, raw);
    expect(await readLocalDataOwner()).toBeNull();
  });

  it("still wipes when a broken marker sits next to another account's sync cursors", async () => {
    await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, JSON.stringify({ v: 1, userId: "" }));
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "a1" });

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(await readLocalDataOwner()).toEqual({
      v: 1,
      userId: "b1",
      kind: "user",
      notice: true,
    });
  });

  it.each([
    ["an empty account id", { accountId: "" }],
    ["a non-string account id", { accountId: 42 }],
  ])(
    "adopts the signed-in session for a pre-marker install whose cursors carry %s",
    async (_label, meta) => {
      await writeJSON(DB_KEYS.syncMetadata, meta);

      expect(await reconcileLocalDataOwner(accountA, wipe)).toBe("claimed");
      expect(wipe).not.toHaveBeenCalled();
      expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
    },
  );
});

describe("a device released by an account deletion", () => {
  it("is claimed without a wipe when an account signs in before any guest", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    await releaseLocalDataOwner();

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("claimed");
    expect(wipe).not.toHaveBeenCalled();
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "b1", kind: "user" });
    expect(await localDataBelongsTo(accountB)).toBe(true);
  });

  it("belongs to nobody until claimed", async () => {
    await releaseLocalDataOwner();
    expect(await localDataBelongsTo(accountA)).toBe(false);
    expect(await localDataBelongsTo(guestG)).toBe(false);
  });
});

describe("handoff ordering and failures", () => {
  it("moves the owner only after the wipe resolved", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    let ownerDuringWipe: unknown;
    wipe.mockImplementationOnce(async () => {
      ownerDuringWipe = await readLocalDataOwner();
    });

    await reconcileLocalDataOwner(accountB, wipe);

    expect(ownerDuringWipe).toEqual({ v: 1, userId: "a1", kind: "user" });
  });

  it("rejects when the owner can't be recorded after the wipe, and wipes again next time", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    failNextOwnerWrite();

    await expect(reconcileLocalDataOwner(accountB, wipe)).rejects.toThrow("disk full");
    expect(await readLocalDataOwner()).toEqual({ v: 1, userId: "a1", kind: "user" });
    expect(await localDataBelongsTo(accountB)).toBe(false);

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(2);
  });

  it("rejects before any wipe when a pre-marker install can't record its owner", async () => {
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "a1" });
    failNextOwnerWrite();

    await expect(reconcileLocalDataOwner(accountB, wipe)).rejects.toThrow("disk full");
    expect(wipe).not.toHaveBeenCalled();
    expect(await localDataBelongsTo(accountB)).toBe(false);
  });

  it("wipes once when two reconciles for the new account race", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });

    const outcomes = await Promise.all([
      reconcileLocalDataOwner(accountB, wipe),
      reconcileLocalDataOwner(accountB, wipe),
    ]);

    expect(outcomes).toEqual(["wiped", "kept"]);
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it("keeps the queue usable after a failed handoff", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    wipe.mockRejectedValueOnce(new Error("crash"));

    const failed = reconcileLocalDataOwner(accountB, wipe);
    const check = localDataBelongsTo(accountA);

    await expect(failed).rejects.toThrow("crash");
    expect(await check).toBe(true);
  });

  it("never wipes for a guest while an account's data is parked, then wipes for another account", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });

    expect(await reconcileLocalDataOwner(guestG, wipe)).toBe("kept");
    expect(wipe).not.toHaveBeenCalled();
    expect(await localDataBelongsTo(guestG)).toBe(false);

    expect(await reconcileLocalDataOwner(accountB, wipe)).toBe("wiped");
    expect(wipe).toHaveBeenCalledTimes(1);
  });
});

describe("acknowledgeHandoffNotice", () => {
  it("writes nothing when no notice is owed", async () => {
    await seedOwner({ v: 1, userId: "a1", kind: "user" });
    setItem.mockClear();

    await acknowledgeHandoffNotice();

    expect(setItem).not.toHaveBeenCalled();
  });

  it("writes nothing on a device with no marker", async () => {
    setItem.mockClear();
    await acknowledgeHandoffNotice();
    expect(setItem).not.toHaveBeenCalled();
    expect(await readLocalDataOwner()).toBeNull();
  });
});
