import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { clearDownloadedScriptPack } from "@/lib/cache-manager";
import { clearChildSession } from "@/lib/circles/child-session";
import { clearPendingExternalCommands } from "@/lib/external-commands/native-bridge";
import { clearPrintableExports } from "@/lib/printable/export-document";
import { deleteRecitationModelFiles } from "@/lib/quran-companion/model/model-store";
import { loadRecentSearches, pushRecentSearch } from "@/lib/search-history";
import { clearOcrBrowserData } from "@/lib/timetable-ocr/recognize";
import { deleteVaultKey } from "@/lib/vault/vault";
import { isVaultSessionUnlocked, markVaultUnlocked } from "@/lib/vault/vault-lock";
import { wipeLocalDeviceData } from "@/lib/wipe-local-data";
import { cancelAll } from "@/notifications/scheduler";
import { quranListenerStore } from "@/stores/quran-listener-store";
import { quranRootsStore } from "@/stores/quran-roots-store";
import { reloadAllStores } from "@/stores/reload-all-stores";
import { flushPendingZikrWrites } from "@/stores/tracker-store";

jest.mock("@/stores/tracker-store", () => ({
  ...jest.requireActual("@/stores/tracker-store"),
  flushPendingZikrWrites: jest.fn(async () => undefined),
}));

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

jest.mock("@/stores/quran-roots-store", () => {
  const clear = jest.fn(async () => undefined);
  return { quranRootsStore: { getState: () => ({ clear }) } };
});

jest.mock("@/lib/quran-companion/model/model-store", () => ({
  deleteRecitationModelFiles: jest.fn(async () => undefined),
}));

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

jest.mock("@/lib/circles/child-session", () => ({
  clearChildSession: jest.fn(async () => undefined),
}));

jest.mock("@/lib/vault/vault", () => ({
  ...jest.requireActual("@/lib/vault/vault"),
  deleteVaultKey: jest.fn(async () => undefined),
}));

jest.mock("@/stores/reload-all-stores", () => ({
  reloadAllStores: jest.fn(async () => undefined),
}));

jest.mock(
  "@/notifications/scheduler",
  () => require("@/test-support/mocks/notifications-scheduler").notificationsSchedulerMock,
);

jest.mock("@/lib/storage/safe-secure-store", () => ({
  deleteSecureItem: jest.fn(async () => undefined),
  setSecureItem: jest.fn(async () => undefined),
}));

const asMock = (fn: unknown) => fn as jest.Mock;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe("wipeLocalDeviceData when a step fails", () => {
  it("still wipes when landing buffered tasbeeh taps rejects", async () => {
    asMock(flushPendingZikrWrites).mockRejectedValueOnce(new Error("storage busy"));
    await writeJSON(DB_KEYS.prayerLogs, { "fajr::2026-11-30": { status: "prayed" } });
    await pushRecentSearch("fatiha");

    await expect(wipeLocalDeviceData()).resolves.toBeUndefined();

    expect(flushPendingZikrWrites).toHaveBeenCalledTimes(1);
    expect(await readJSON(DB_KEYS.prayerLogs, null)).toBeNull();
    expect(await loadRecentSearches()).toEqual([]);
    expect(reloadAllStores).toHaveBeenCalledTimes(1);
  });

  it("deletes the recitation model files directly when the listener store cannot remove them", async () => {
    asMock(quranListenerStore.getState().remove).mockRejectedValueOnce(new Error("busy"));

    await wipeLocalDeviceData();

    expect(deleteRecitationModelFiles).toHaveBeenCalledTimes(1);
    expect(reloadAllStores).toHaveBeenCalledTimes(1);
  });

  it("does not touch the model files when the listener store removed them", async () => {
    await wipeLocalDeviceData();

    expect(quranListenerStore.getState().remove).toHaveBeenCalledTimes(1);
    expect(deleteRecitationModelFiles).not.toHaveBeenCalled();
  });

  it("finishes the wipe when every best-effort cleanup rejects", async () => {
    for (const fn of [
      clearDownloadedScriptPack,
      quranRootsStore.getState().clear,
      deleteVaultKey,
      clearChildSession,
      clearPrintableExports,
      clearPendingExternalCommands,
      clearOcrBrowserData,
      cancelAll,
    ]) {
      asMock(fn).mockRejectedValueOnce(new Error("unavailable"));
    }
    markVaultUnlocked();
    await writeJSON(DB_KEYS.zikrProgress, { a: 1 });

    await expect(wipeLocalDeviceData()).resolves.toBeUndefined();

    expect(await readJSON(DB_KEYS.zikrProgress, null)).toBeNull();
    expect(isVaultSessionUnlocked()).toBe(false);
    expect(clearDownloadedScriptPack).toHaveBeenCalledTimes(1);
    expect(quranRootsStore.getState().clear).toHaveBeenCalledTimes(1);
    expect(reloadAllStores).toHaveBeenCalledTimes(1);
  });
});
