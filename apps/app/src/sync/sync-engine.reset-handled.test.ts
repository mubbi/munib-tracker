/**
 * "Reset app data" on this device, then the first sync (#1 of the sync
 * review): the local wipe erases the sync metadata, so without
 * `markResetHandled` the cursor-less full pull returns the server's reset
 * marker and wipes the device a second time. Runs the real
 * `wipeLocalDeviceData` (only native / file-system side effects are mocked),
 * wrapped in a spy to count the wipes.
 */
import type { SyncPullResponseDto, SyncRecordDto } from "@munib-tracker/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { syncPull, syncPush } from "@/api/endpoints";
import type { StoredSession } from "@/auth/session-store";
import { PrayerRepository } from "@/db";
import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { wipeLocalDeviceData } from "@/lib/wipe-local-data";

import {
  __setBlobSyncModuleForTests,
  markRememberedResetHandled,
  markResetHandled,
  readSyncMetadata,
  rememberServerReset,
  runSync,
  SYNC_PULL_PAGE_SIZE,
  SYNC_PULL_VERSION,
} from "./sync-engine";

jest.mock("@/api/endpoints", () => ({
  syncPull: jest.fn(),
  syncPush: jest.fn(),
}));

// The real wipe, counted.
jest.mock("@/lib/wipe-local-data", () => {
  const actual = jest.requireActual("@/lib/wipe-local-data");
  return { wipeLocalDeviceData: jest.fn(actual.wipeLocalDeviceData) };
});

// Native / file-system side effects of the wipe (as in wipe-local-data.test.ts).
jest.mock("@/lib/cache-manager", () => ({
  clearDownloadedAudio: jest.fn(async () => undefined),
  clearDownloadedQcfFonts: jest.fn(async () => undefined),
  clearDownloadedScriptPack: jest.fn(async () => undefined),
}));
jest.mock("@/lib/appSurfaces/widgets/snapshotStorage", () => ({
  emptyWidgetSnapshot: () => ({ version: 1 }),
  writeWidgetSnapshot: jest.fn(async () => undefined),
}));
jest.mock("@/stores/quran-listener-store", () => {
  const remove = jest.fn(async () => undefined);
  return { quranListenerStore: { getState: () => ({ remove }) } };
});
jest.mock("@/stores/quran-pronunciation-store", () => ({
  wipePronunciationModels: jest.fn(async () => undefined),
}));
jest.mock("@/lib/printable/export-document", () => ({
  clearPrintableExports: jest.fn(async () => undefined),
}));
jest.mock("@/lib/external-commands/native-bridge", () => ({
  clearPendingExternalCommands: jest.fn(async () => undefined),
}));
jest.mock("@/lib/timetable-ocr/recognize", () => ({
  clearOcrBrowserData: jest.fn(async () => undefined),
}));
jest.mock("@/stores/reload-all-stores", () => ({
  reloadAllStores: jest.fn(async () => undefined),
}));
jest.mock(
  "@/notifications/scheduler",
  () => require("@/test-support/mocks/notifications-scheduler").notificationsSchedulerMock,
);
jest.mock("@/lib/storage/safe-secure-store", () => ({
  getSecureItem: jest.fn(async () => null),
  deleteSecureItem: jest.fn(async () => undefined),
  setSecureItem: jest.fn(async () => true),
}));

__setBlobSyncModuleForTests(require("./blob-sync") as typeof import("./blob-sync"));

const mockPull = syncPull as jest.MockedFunction<typeof syncPull>;
const mockPush = syncPush as jest.MockedFunction<typeof syncPush>;
const mockWipe = wipeLocalDeviceData as jest.MockedFunction<typeof wipeLocalDeviceData>;

const user: StoredSession = {
  accessToken: "access",
  refreshToken: "refresh",
  accountType: "user",
  userId: "u1",
};

const RESET_AT = "2026-07-03T12:00:00.000Z";

const resetMarker = (updatedAt: string) =>
  ({
    entity: "data_reset",
    id: "data_reset",
    data: { resetAt: updatedAt },
    updatedAt,
  }) as unknown as SyncRecordDto;

const prayerLog = (date: string, updatedAt: string, deletedAt?: string) =>
  ({
    entity: "prayer_logs",
    id: `fajr::${date}`,
    data: { id: `r-${date}`, prayerId: "fajr", date, status: "completed", updatedAt },
    updatedAt,
    ...(deletedAt ? { deletedAt } : {}),
  }) as SyncRecordDto;

function pull(changes: SyncRecordDto[]): SyncPullResponseDto {
  return { changes, serverTime: "2026-07-04T00:00:00.000Z" };
}

/** This device before "Reset app data": synced cursors and data. */
async function seedSyncedDevice(): Promise<void> {
  await writeJSON(DB_KEYS.syncMetadata, {
    accountId: user.userId,
    privacyCleanup: 1,
    lastSyncedAt: "2026-07-02T00:00:00.000Z",
    pullVersion: SYNC_PULL_VERSION,
    lastPushedAt: "2026-07-02T00:00:00.000Z",
  });
  await PrayerRepository.upsertLog({
    id: "before",
    prayerId: "isha",
    date: "2026-07-01",
    status: "completed",
    updatedAt: "2026-07-01T19:00:00.000Z",
    source: "manual",
  });
}

/** "Reset app data": the server reset (at RESET_AT), the local wipe, the helper. */
async function resetAppDataLocally(): Promise<void> {
  await wipeLocalDeviceData();
  await markResetHandled(user.userId, RESET_AT);
  mockWipe.mockClear();
}

/** Set up after the reset: a Salah logged and a device-only setting. */
async function useAppAfterReset(): Promise<void> {
  await PrayerRepository.upsertLog({
    id: "after",
    prayerId: "dhuhr",
    date: "2026-07-03",
    status: "completed",
    updatedAt: "2026-07-03T13:00:00.000Z",
    source: "manual",
  });
  await writeJSON(DB_KEYS.devicePreferences, { hapticsEnabled: false });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockPull.mockReset();
  mockPush.mockReset();
  mockWipe.mockClear();
  mockPush.mockResolvedValue({ accepted: 0, conflicts: [], serverTime: "" });
});

describe("markResetHandled", () => {
  it("leaves only the account and the handled reset after the local wipe", async () => {
    await seedSyncedDevice();
    await wipeLocalDeviceData();
    await expect(readSyncMetadata()).resolves.toEqual({});

    await markResetHandled(user.userId, RESET_AT);

    await expect(readSyncMetadata()).resolves.toEqual({
      accountId: user.userId,
      privacyCleanup: 1,
      lastResetAt: RESET_AT,
    });
  });

  it("keeps a newer reset this account already handled", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: user.userId,
      lastResetAt: "2026-08-01T00:00:00.000Z",
    });
    await markResetHandled(user.userId, RESET_AT);
    await expect(readSyncMetadata()).resolves.toMatchObject({
      lastResetAt: "2026-08-01T00:00:00.000Z",
    });
  });

  it("ignores another account's handled reset", async () => {
    await writeJSON(DB_KEYS.syncMetadata, {
      accountId: "someone-else",
      lastResetAt: "2026-08-01T00:00:00.000Z",
      lastSyncedAt: "2026-08-01T00:00:00.000Z",
    });
    await markResetHandled(user.userId, RESET_AT);
    await expect(readSyncMetadata()).resolves.toEqual({
      accountId: user.userId,
      privacyCleanup: 1,
      lastResetAt: RESET_AT,
    });
  });
});

describe("the first sync after Reset app data", () => {
  it("does not wipe again for the reset's own marker, and pulls everything after it", async () => {
    await seedSyncedDevice();
    await resetAppDataLocally();
    await useAppAfterReset();
    mockPull.mockResolvedValue(
      pull([
        // Superseded by the reset (a tombstoned pre-reset row): stays dead.
        prayerLog("2026-07-01", RESET_AT, RESET_AT),
        prayerLog("2026-06-30", "2026-06-30T05:00:00.000Z"),
        resetMarker(RESET_AT),
        // Another device wrote this after the reset: applies.
        prayerLog("2026-07-03", "2026-07-03T14:00:00.000Z"),
      ]),
    );

    const result = await runSync(user);

    expect(result.status).toBe("ok");
    expect(mockWipe).not.toHaveBeenCalled();
    // A full pull (no cursor) and a full push of what was entered since the reset.
    expect(mockPull).toHaveBeenCalledWith("access", undefined, { limit: SYNC_PULL_PAGE_SIZE });
    const pushed = mockPush.mock.calls.flatMap((call) => call[1] as SyncRecordDto[]);
    expect(pushed.map((r) => r.id)).toContain("dhuhr::2026-07-03");
    // Post-reset data (local and remote) is kept; pre-reset rows stay gone.
    await expect(PrayerRepository.getLog("dhuhr", "2026-07-03")).resolves.toBeDefined();
    await expect(PrayerRepository.getLog("fajr", "2026-07-03")).resolves.toBeDefined();
    await expect(PrayerRepository.getLog("fajr", "2026-06-30")).resolves.toBeUndefined();
    await expect(PrayerRepository.getLog("isha", "2026-07-01")).resolves.toBeUndefined();
    // Device-only data entered after the reset survives.
    await expect(readJSON(DB_KEYS.devicePreferences, null)).resolves.toEqual({
      hapticsEnabled: false,
    });
    await expect(readSyncMetadata()).resolves.toMatchObject({
      accountId: user.userId,
      lastResetAt: RESET_AT,
      lastSyncedAt: "2026-07-04T00:00:00.000Z",
      pullVersion: SYNC_PULL_VERSION,
    });
  });

  it("matches the marker as an instant, whatever the timestamp's precision", async () => {
    await resetAppDataLocally();
    mockPull.mockResolvedValue(pull([resetMarker("2026-07-03T12:00:00Z")]));

    await runSync(user);

    expect(mockWipe).not.toHaveBeenCalled();
  });

  it("still wipes for a newer reset (made from another device since)", async () => {
    await seedSyncedDevice();
    await resetAppDataLocally();
    await useAppAfterReset();
    const newer = "2026-07-03T18:00:00.000Z";
    mockPull.mockResolvedValue(pull([resetMarker(newer)]));

    await runSync(user);

    expect(mockWipe).toHaveBeenCalledTimes(1);
    await expect(PrayerRepository.getLog("dhuhr", "2026-07-03")).resolves.toBeUndefined();
    await expect(readSyncMetadata()).resolves.toMatchObject({ lastResetAt: newer });
  });

  it("without the helper the same pull wipes the device a second time (the bug)", async () => {
    await seedSyncedDevice();
    await wipeLocalDeviceData();
    mockWipe.mockClear();
    await useAppAfterReset();
    mockPull.mockResolvedValue(pull([resetMarker(RESET_AT)]));

    await runSync(user);

    expect(mockWipe).toHaveBeenCalledTimes(1);
    await expect(readJSON(DB_KEYS.devicePreferences, null)).resolves.toBeNull();
  });
});

describe("a reset remembered until the local wipe has run", () => {
  it("records the remembered reset after the wipe, so the next sync does not wipe again", async () => {
    await seedSyncedDevice();
    rememberServerReset(user.userId, RESET_AT);
    await wipeLocalDeviceData();
    mockWipe.mockClear();

    await markRememberedResetHandled();
    await expect(readSyncMetadata()).resolves.toMatchObject({ lastResetAt: RESET_AT });
    mockPull.mockResolvedValue(pull([resetMarker(RESET_AT)]));
    await runSync(user);

    expect(mockWipe).not.toHaveBeenCalled();
  });

  it("records nothing when no reset is waiting (or it was recorded already)", async () => {
    rememberServerReset(user.userId, RESET_AT);
    await markRememberedResetHandled();
    await writeJSON(DB_KEYS.syncMetadata, {});

    await markRememberedResetHandled();

    await expect(readSyncMetadata()).resolves.toEqual({});
  });
});

describe("several reset markers in one pull", () => {
  it("wipes once for the newest and keeps only what was written after it", async () => {
    await resetAppDataLocally();
    const newest = "2026-07-03T18:00:00.000Z";
    mockPull.mockResolvedValue(
      pull([
        resetMarker(RESET_AT),
        prayerLog("2026-07-03", "2026-07-03T15:00:00.000Z"),
        resetMarker(newest),
        prayerLog("2026-07-04", "2026-07-03T19:00:00.000Z"),
      ]),
    );

    await runSync(user);

    expect(mockWipe).toHaveBeenCalledTimes(1);
    await expect(PrayerRepository.getLog("fajr", "2026-07-03")).resolves.toBeUndefined();
    await expect(PrayerRepository.getLog("fajr", "2026-07-04")).resolves.toBeDefined();
    await expect(readSyncMetadata()).resolves.toMatchObject({ lastResetAt: newest });
  });

  it("compares a timestamp that does not parse as text", async () => {
    await resetAppDataLocally();
    // "garbage" sorts after any ISO date, so it reads as a reset not handled yet.
    mockPull.mockResolvedValue(pull([resetMarker("garbage")]));

    await runSync(user);

    expect(mockWipe).toHaveBeenCalledTimes(1);
  });
});
