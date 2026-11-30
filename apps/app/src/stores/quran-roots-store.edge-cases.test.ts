import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { getNetworkStateAsync } from "expo-network";

import { fetchMorphology, readCachedMorphology } from "@/api/quran-morphology";
import { DB_KEYS } from "@/db/keys";
import { removeKey, storageShardKey } from "@/db/store";
import { MorphologyError, QAC_MORPHOLOGY } from "@/lib/quran-morphology/source";
import { deferred } from "@/test-support/async";
import { buildFixtureIndex, readQacFixture } from "@/test-support/quran-morphology";

import {
  quranRootsStore,
  readPersistedRootIndex,
  resetQuranRootsStore,
  useEnsureRootIndex,
  useRootDataStatus,
  useRootIndex,
  writePersistedRootIndex,
  yieldToUi,
} from "./quran-roots-store";

jest.mock("@/api/quran-morphology", () => ({
  fetchMorphology: jest.fn(),
  readCachedMorphology: jest.fn(),
}));
jest.mock("@/lib/quran", () => ({
  getSurahAyahs: (surah: number) => {
    const { loadBundledSurahArabic } = jest.requireActual("@/test-support/quran-morphology");
    const map = loadBundledSurahArabic(surah) as Record<string, string>;
    return Object.entries(map).map(([ayah, arabic]) => ({ surah, ayah: Number(ayah), arabic }));
  },
}));
jest.mock("@/lib/quran-morphology/raw-store", () => ({
  deleteStoredMorphology: jest.fn(async () => {}),
  storedMorphologyBytes: jest.fn(async () => 0),
}));
jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(),
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET", CELLULAR: "CELLULAR" },
}));

type FetchOptions = {
  signal: { cancelled: boolean; onCancel?: () => void };
  onProgress: (p: { bytesDone: number; bytesTotal: number }) => void;
  onVerifying: () => void;
};

const mockFetch = fetchMorphology as jest.Mock;
const mockCached = readCachedMorphology as jest.Mock;
const mockNetwork = getNetworkStateAsync as jest.Mock;
const state = () => quranRootsStore.getState();

async function waitForStatus(status: string) {
  await waitFor(() => expect(state().status).toBe(status));
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetQuranRootsStore();
  mockFetch.mockReset();
  mockCached.mockReset();
  mockNetwork.mockReset();
  mockNetwork.mockResolvedValue({ type: "WIFI" });
});

describe("persisted index", () => {
  it("is not current when a shard is missing", async () => {
    await writePersistedRootIndex(
      await buildFixtureIndex("qac-excerpt.txt", QAC_MORPHOLOGY.sha256),
    );
    expect(await readPersistedRootIndex()).not.toBeNull();
    await removeKey(storageShardKey(DB_KEYS.quranRootIndex, "forms"));
    expect(await readPersistedRootIndex()).toBeNull();
  });

  it("yieldToUi resolves once the UI is idle", async () => {
    await expect(yieldToUi()).resolves.toBeUndefined();
  });
});

describe("ensure", () => {
  it.each(["ready", "downloading", "verifying", "failed"] as const)(
    "does nothing while %s",
    async (status) => {
      quranRootsStore.setState({ status });
      await state().ensure();
      expect(state().status).toBe(status);
      expect(mockCached).not.toHaveBeenCalled();
    },
  );

  it("shares one in-flight check between callers (also once building)", async () => {
    const cached = deferred<string | null>();
    mockCached.mockReturnValue(cached.promise);
    const first = state().ensure();
    const second = state().ensure();
    expect(second).toBe(first);
    quranRootsStore.setState({ status: "building" });
    expect(state().ensure()).toBe(first);
    cached.resolve(null);
    await first;
    expect(mockCached).toHaveBeenCalledTimes(1);
    expect(state().status).toBe("needs-download");
  });

  it("marks a bad cached copy as failed with its typed error", async () => {
    mockCached.mockRejectedValue(new MorphologyError("morphology-hash"));
    await state().ensure();
    expect(state()).toMatchObject({ status: "failed", error: "morphology-hash" });
  });

  it("offers the download again after any other read error", async () => {
    mockCached.mockRejectedValue(new Error("disk"));
    await state().ensure();
    expect(state()).toMatchObject({ status: "needs-download", error: "download-failed" });
  });
});

describe("download", () => {
  it.each(["downloading", "verifying", "building"] as const)(
    "reports busy while %s",
    async (status) => {
      quranRootsStore.setState({ status });
      await expect(state().download({ wifiOnly: false })).resolves.toBe("busy");
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it("asks to confirm cellular when the network state cannot be read", async () => {
    mockNetwork.mockRejectedValue(new Error("no permission"));
    await expect(state().download({ wifiOnly: true })).resolves.toBe("needs-cellular-confirm");
  });

  it("starts on Ethernet, and on cellular once allowed", async () => {
    mockFetch.mockReturnValue(new Promise(() => undefined));
    mockNetwork.mockResolvedValue({ type: "ETHERNET" });
    await expect(state().download({ wifiOnly: true })).resolves.toBe("started");
    resetQuranRootsStore();
    mockNetwork.mockResolvedValue({ type: "CELLULAR" });
    await expect(state().download({ wifiOnly: true, allowCellular: true })).resolves.toBe(
      "started",
    );
  });

  it("reports byte progress and the verifying phase", async () => {
    const result = deferred<string>();
    let options: FetchOptions | undefined;
    mockFetch.mockImplementation((o: FetchOptions) => {
      options = o;
      return result.promise;
    });
    await state().download({ wifiOnly: false });
    await act(async () => options?.onProgress({ bytesDone: 50, bytesTotal: 200 }));
    expect(state().progress).toBe(0.25);
    await act(async () => options?.onProgress({ bytesDone: 300, bytesTotal: 200 }));
    expect(state().progress).toBe(1);
    await act(async () => options?.onProgress({ bytesDone: 10, bytesTotal: 0 }));
    expect(state().progress).toBe(0);
    await act(async () => options?.onVerifying());
    expect(state().status).toBe("verifying");
    result.resolve(readQacFixture());
    await waitForStatus("ready");
  });

  it("cancel aborts the transfer and returns to needs-download", async () => {
    const result = deferred<string>();
    const onCancel = jest.fn(() => result.reject(new MorphologyError("download-cancelled")));
    mockFetch.mockImplementation((o: FetchOptions) => {
      o.signal.onCancel = onCancel;
      return result.promise;
    });
    await state().download({ wifiOnly: false });
    state().cancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
    await waitForStatus("needs-download");
    expect(state()).toMatchObject({ progress: 0, error: null });
    // Nothing in flight any more: a second cancel is a no-op.
    state().cancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("a fetch that resolves after cancel is treated as cancelled", async () => {
    const result = deferred<string>();
    mockFetch.mockReturnValue(result.promise);
    await state().download({ wifiOnly: false });
    state().cancel();
    result.resolve(readQacFixture());
    await waitForStatus("needs-download");
    expect(state().index).toBeNull();
  });

  it("a fetch that fails after cancel is treated as cancelled, not failed", async () => {
    const result = deferred<string>();
    mockFetch.mockReturnValue(result.promise);
    await state().download({ wifiOnly: false });
    state().cancel();
    result.reject(new Error("socket closed"));
    await waitForStatus("needs-download");
    expect(state().error).toBeNull();
  });

  it("an older cancelled download does not release a newer one's cancel handle", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const onSecondCancel = jest.fn();
    mockFetch.mockReturnValueOnce(first.promise).mockImplementationOnce((o: FetchOptions) => {
      o.signal.onCancel = onSecondCancel;
      return second.promise;
    });
    await state().download({ wifiOnly: false });
    // A data reset mid-download, then a fresh download.
    resetQuranRootsStore();
    await state().download({ wifiOnly: false });
    first.reject(new MorphologyError("download-cancelled"));
    await act(async () => {
      await Promise.resolve();
    });
    state().cancel();
    expect(onSecondCancel).toHaveBeenCalledTimes(1);
    second.reject(new MorphologyError("download-cancelled"));
    await waitForStatus("needs-download");
  });
});

describe("hooks", () => {
  it("useEnsureRootIndex loads the index; the selectors follow the store", async () => {
    await writePersistedRootIndex(
      await buildFixtureIndex("qac-excerpt.txt", QAC_MORPHOLOGY.sha256),
    );
    const { result } = await renderHook(() => {
      useEnsureRootIndex();
      return { index: useRootIndex(), status: useRootDataStatus() };
    });
    await waitFor(() => expect(result.current.status.status).toBe("ready"));
    expect(result.current.status).toEqual({ status: "ready", progress: 1, error: null });
    expect(result.current.index?.counts.rHm).toBe(4);
  });

  it("useEnsureRootIndex(false) never checks", async () => {
    const { result } = await renderHook(() => {
      useEnsureRootIndex(false);
      return useRootDataStatus();
    });
    expect(result.current.status).toBe("idle");
    expect(mockCached).not.toHaveBeenCalled();
  });
});
