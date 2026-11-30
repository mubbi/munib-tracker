import {
  getApiBaseUrl,
  setTokenRefresher,
  WEB_COOKIE_SESSION_TOKEN,
} from "@munib-tracker/api-client";
import { act, renderHook } from "@testing-library/react-native";

import { deferred } from "@/test-support/async";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import {
  mockDownloadToUri,
  resetNativeFileStoreMock,
} from "@/test-support/mocks/native-file-store";
import { usePlatform } from "@/test-support/platform";

import { downloadAuthedFile, fetchAuthedBlob, useAuthedMediaUri } from "./authed-media";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);

let counter = 0;
/** A private attachment on the configured API host. */
const apiMedia = () => `${getApiBaseUrl()}/user-media/edge-${++counter}/content`;

const blobResponse = (status = 200) => ({
  ...fakeResponse("bytes", { status }),
  blob: async () => new Blob(["bytes"]),
});

beforeEach(() => {
  resetNativeFileStoreMock();
  setTokenRefresher(null);
});

afterAll(() => {
  setTokenRefresher(null);
});

describe("downloadAuthedFile refresh edge cases (native)", () => {
  it("does not retry an API 401 when no refresher is registered", async () => {
    mockDownloadToUri.mockResolvedValueOnce({ uri: "file:///cache/a", status: 401 });
    await expect(downloadAuthedFile(apiMedia(), "file:///cache/a")).rejects.toThrow("(401)");
    expect(mockDownloadToUri).toHaveBeenCalledTimes(1);
  });

  it("does not retry an API 401 when the refresher signs out", async () => {
    const refresher = jest.fn(async () => null);
    setTokenRefresher(refresher);
    mockDownloadToUri.mockResolvedValueOnce({ uri: "file:///cache/a", status: 401 });
    await expect(downloadAuthedFile(apiMedia(), "file:///cache/a")).rejects.toThrow("(401)");
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(mockDownloadToUri).toHaveBeenCalledTimes(1);
  });

  it("retries a cookie session with no extra headers", async () => {
    setTokenRefresher(async () => WEB_COOKIE_SESSION_TOKEN);
    mockDownloadToUri.mockResolvedValueOnce({ uri: "file:///cache/a", status: 401 });
    const uri = apiMedia();
    await expect(downloadAuthedFile(uri, "file:///cache/a")).resolves.toBe("file:///cache/a");
    expect(mockDownloadToUri).toHaveBeenCalledTimes(2);
    expect(mockDownloadToUri).toHaveBeenLastCalledWith(uri, "file:///cache/a", {});
  });
});

describe("fetchAuthedBlob on web", () => {
  usePlatform({ OS: "web" });

  it("does not retry a 401 from another host", async () => {
    const refresher = jest.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = mockFetch(blobResponse(401) as never);
    await expect(fetchAuthedBlob("https://cdn.elsewhere.example/a.png")).rejects.toThrow(
      "Failed to load attachment (401)",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refresher).not.toHaveBeenCalled();
  });

  it("retries an API 401 with the refreshed bearer", async () => {
    setTokenRefresher(async () => "fresh");
    const fetchMock = mockFetch(blobResponse(401) as never, blobResponse() as never);
    await expect(fetchAuthedBlob(apiMedia())).resolves.toBeInstanceOf(Blob);
    expect(fetchMock.mock.calls[1][1].headers).toMatchObject({ Authorization: "Bearer fresh" });
  });
});

describe("useAuthedMediaUri ignores results for a replaced URI", () => {
  it("drops a late success and a late failure of the previous URI", async () => {
    const [first, second, third] = [apiMedia(), apiMedia(), apiMedia()];
    const firstDownload = deferred<{ uri: string; status: number }>();
    const secondDownload = deferred<{ uri: string; status: number }>();
    const thirdDownload = deferred<{ uri: string; status: number }>();
    mockDownloadToUri
      .mockReturnValueOnce(firstDownload.promise)
      .mockReturnValueOnce(secondDownload.promise)
      .mockReturnValueOnce(thirdDownload.promise);

    const { result, rerender } = await renderHook(({ uri }) => useAuthedMediaUri(uri), {
      initialProps: { uri: first },
    });
    await rerender({ uri: second });
    await act(async () => {
      firstDownload.resolve({ uri: "file:///cache/first", status: 200 });
    });
    expect(result.current).toEqual({ uri: null, failed: false });

    await rerender({ uri: third });
    await act(async () => {
      secondDownload.resolve({ uri: "file:///cache/second", status: 500 });
    });
    expect(result.current).toEqual({ uri: null, failed: false });

    await act(async () => {
      thirdDownload.resolve({ uri: "file:///cache/third", status: 200 });
    });
    expect(result.current).toEqual({ uri: "file:///cache/third", failed: false });
  });
});
