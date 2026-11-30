import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { CACHE_GROUPS, clearCacheKeys, getCacheSummary } from "@/lib/cache-manager";
import * as rawStore from "@/lib/quran-morphology/raw-store";
import * as rootsStore from "@/stores/quran-roots-store";

beforeEach(async () => {
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("Qur'an roots cache group", () => {
  it("counts the downloaded corpus file next to its on-device index", async () => {
    jest.spyOn(rawStore, "storedMorphologyBytes").mockResolvedValue(5000);
    await AsyncStorage.setItem(DB_KEYS.quranRootIndex, "i".repeat(10));
    const roots = (await getCacheSummary()).find((g) => g.id === "quranRoots");
    expect(roots).toMatchObject({ bytes: 5010, count: 1 });
  });

  it("reports no file when the corpus was never downloaded", async () => {
    jest.spyOn(rawStore, "storedMorphologyBytes").mockResolvedValue(0);
    const roots = (await getCacheSummary()).find((g) => g.id === "quranRoots");
    expect(roots).toMatchObject({ bytes: 0, count: 0 });
  });

  it("clears the corpus file and resets the roots store with the index", async () => {
    const deleteSpy = jest.spyOn(rawStore, "deleteStoredMorphology").mockResolvedValue(undefined);
    const resetSpy = jest.spyOn(rootsStore, "resetQuranRootsStore").mockImplementation(() => {});
    await AsyncStorage.setItem(DB_KEYS.quranRootIndex, "index");

    const group = CACHE_GROUPS.find((g) => g.id === "quranRoots");
    await clearCacheKeys(group?.keys ?? []);

    expect(await AsyncStorage.getItem(DB_KEYS.quranRootIndex)).toBeNull();
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it("leaves the corpus alone when other caches are cleared", async () => {
    const deleteSpy = jest.spyOn(rawStore, "deleteStoredMorphology").mockResolvedValue(undefined);
    await clearCacheKeys([DB_KEYS.hadithBookCache]);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
