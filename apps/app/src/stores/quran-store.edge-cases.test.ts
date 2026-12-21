import AsyncStorage from "@react-native-async-storage/async-storage";

import { DEFAULT_QURAN_PREFS, QuranRepository } from "@/db/repositories/quran-repository";

import { continueStore } from "./continue-store";
import {
  devicePreferencesStore,
  getDevicePreference,
  resetDevicePreferencesStore,
} from "./device-preferences-store";
import { quranStore, useQuranActions } from "./quran-store";

beforeEach(async () => {
  await AsyncStorage.clear();
  resetDevicePreferencesStore();
  quranStore.setState({
    prefs: DEFAULT_QURAN_PREFS,
    lastRead: null,
    bookmarks: [],
    isReady: false,
  });
  continueStore.setState({ activity: null, isReady: false });
});

describe("updatePrefs with TTS voices (device preference, B4)", () => {
  it("diverts voices to the device store and skips the repository when nothing else changed", async () => {
    const spy = jest.spyOn(QuranRepository, "updatePrefs");
    const voices = { en: "samantha" };
    await quranStore.getState().updatePrefs({ ttsVoiceByLang: voices });
    expect(getDevicePreference("ttsVoiceByLang")).toEqual(voices);
    expect(spy).not.toHaveBeenCalled();
    // The device write re-overlays what readers see.
    expect(quranStore.getState().prefs.ttsVoiceByLang).toEqual(voices);
    spy.mockRestore();
  });

  it("writes the rest of the patch to the repository", async () => {
    await quranStore
      .getState()
      .updatePrefs({ ttsVoiceByLang: { ar: "maged" }, readerLayout: "page" });
    expect((await QuranRepository.getPrefs()).readerLayout).toBe("page");
    expect(quranStore.getState().prefs).toMatchObject({
      readerLayout: "page",
      ttsVoiceByLang: { ar: "maged" },
    });
  });

  it("a device change that does not touch the voices keeps the prefs object", async () => {
    const before = quranStore.getState().prefs;
    await devicePreferencesStore.getState().update({ hapticsEnabled: false });
    expect(quranStore.getState().prefs).toBe(before);
  });
});

describe("bookmark removal and undo", () => {
  it("removes a bookmark and restores the exact record", async () => {
    const actions = useQuranActions();
    await actions.toggleBookmark(2, 255);
    const [bookmark] = quranStore.getState().bookmarks;
    if (!bookmark) throw new Error("no bookmark");

    await actions.removeBookmark(2, 255);
    expect(quranStore.getState().bookmarks).toEqual([]);

    await expect(actions.restoreBookmark(bookmark)).resolves.toBe(true);
    expect(quranStore.getState().bookmarks).toEqual([{ ...bookmark, addedAt: expect.any(String) }]);

    // Already there again: the undo is a no-op.
    await expect(actions.restoreBookmark(bookmark)).resolves.toBe(false);
    expect(quranStore.getState().bookmarks).toHaveLength(1);
  });
});
