import * as Network from "expo-network";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { fetchMasjidDetail, fetchMasjidList, MasjidApiError } from "@/lib/masjid/api";
import { installBrowser } from "@/test-support/browser";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import { usePlatformSwitch } from "@/test-support/platform";

jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: true, isInternetReachable: true })),
}));
const mockNetworkState = Network.getNetworkStateAsync as jest.Mock;

// Geohash base32 alphabet (no a/i/l/o).
const CELLS = "0123456789bcdefg".split("").map((c) => `gcpv${c}`);

beforeEach(async () => {
  await writeJSON(DB_KEYS.masjidListCache, {});
  mockNetworkState.mockReset();
  mockNetworkState.mockResolvedValue({ isConnected: true, isInternetReachable: true });
});

describe("fetchMasjidList", () => {
  it("rejects an invalid cell without a request", async () => {
    const fetchMock = mockFetch();
    await expect(fetchMasjidList("not a cell!")).rejects.toMatchObject({
      kind: "unavailable",
      message: "invalid cell",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalises a payload without arrays", async () => {
    mockFetch(fakeResponse({ masjids: null, attribution: "osm", stale: "yes" }));
    await expect(fetchMasjidList("gcpvj")).resolves.toEqual({
      masjids: [],
      attribution: [],
      stale: false,
      offline: false,
    });
  });

  it("maps any other HTTP failure to unavailable", async () => {
    mockFetch(fakeResponse({}, { status: 500 }));
    await expect(fetchMasjidList("gcpvj")).rejects.toBeInstanceOf(MasjidApiError);
  });

  it("keeps only the twelve most recently saved cells", async () => {
    const old: Record<string, unknown> = {};
    CELLS.slice(0, 12).forEach((cell, i) => {
      old[cell] = {
        savedAt: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
        response: { masjids: [], attribution: [], stale: false },
      };
    });
    await writeJSON(DB_KEYS.masjidListCache, old);
    mockFetch(
      fakeResponse({ masjids: [{ osmType: "node", osmId: "5", lat: 1, lon: 1 }], attribution: [] }),
    );

    await fetchMasjidList(CELLS[12]);

    const cache = await readJSON<Record<string, unknown>>(DB_KEYS.masjidListCache, {});
    expect(Object.keys(cache)).toHaveLength(12);
    expect(cache[CELLS[0]]).toBeUndefined();
    expect(cache[CELLS[1]]).toBeDefined();
    expect(cache[CELLS[12]]).toBeDefined();
  });
});

describe("offline detection after a failed request", () => {
  const onPlatform = usePlatformSwitch();

  it("is unavailable when the native network check throws", async () => {
    mockFetch(new Error("Failed to fetch"));
    mockNetworkState.mockRejectedValueOnce(new Error("no module"));
    await expect(fetchMasjidDetail("node", "1")).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("trusts navigator.onLine on web", async () => {
    onPlatform({ OS: "web" });
    mockFetch(new Error("Failed to fetch"));
    const restore = installBrowser({ navigator: { onLine: false } });
    try {
      await expect(fetchMasjidDetail("node", "1")).rejects.toMatchObject({ kind: "offline" });
    } finally {
      restore();
    }
    const restoreOnline = installBrowser({ navigator: { onLine: true } });
    try {
      await expect(fetchMasjidDetail("node", "1")).rejects.toMatchObject({ kind: "unavailable" });
    } finally {
      restoreOnline();
    }
    expect(mockNetworkState).not.toHaveBeenCalled();
  });
});
