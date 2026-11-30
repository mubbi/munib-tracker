import { clearQcfFontCache, resolveCachedQcfFontUri } from "@/lib/qcf-font-cache";
import { reportOssContentDownloadFailure } from "@/lib/report-oss-content-download-failure";
import { mockFetch } from "@/test-support/fetch";
import {
  mockDownloadToUri,
  resetNativeFileStoreMock,
} from "@/test-support/mocks/native-file-store";
import { setPlatform, usePlatform } from "@/test-support/platform";
import { installWebCache, type WebCacheFake } from "@/test-support/web-cache";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);
jest.mock("@/lib/report-oss-content-download-failure", () => ({
  reportOssContentDownloadFailure: jest.fn(),
}));
jest.mock("expo-font", () => ({ loadAsync: jest.fn(), unloadAsync: jest.fn() }));

const report = jest.mocked(reportOssContentDownloadFailure);
const CDN = "https://cdn.jsdelivr.net/gh/nuqayah/qpc-fonts@master/mushaf-v2";
const pageUrl = (page: number) => `${CDN}/QCF2${String(page).padStart(3, "0")}.ttf`;

beforeEach(async () => {
  resetNativeFileStoreMock();
  const restore = setPlatform({ OS: "web" });
  try {
    await clearQcfFontCache();
  } finally {
    restore();
  }
  report.mockClear();
});

/**
 * A transport that rejects without a reason (`Promise.reject()`) leaves no
 * error to rethrow: every source fails, so the cache reports a generic
 * "unavailable" error and falls back to the remote URL.
 */
describe("QCF font sources that reject without a reason", () => {
  it("falls back to the remote URL on native", async () => {
    mockDownloadToUri.mockRejectedValue(undefined);

    await expect(resolveCachedQcfFontUri(21)).resolves.toBe(pageUrl(21));

    expect(mockDownloadToUri).toHaveBeenCalledTimes(4);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        contentKey: "qcf_font:page:21",
        errorMessage: `QCF font unavailable: ${pageUrl(21)}`,
      }),
    );
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });
    let web: WebCacheFake;

    beforeEach(() => {
      web = installWebCache();
    });
    afterEach(() => web.restore());

    it("falls back to the remote URL", async () => {
      const fetchMock = mockFetch();
      fetchMock.mockRejectedValue(undefined);

      await expect(resolveCachedQcfFontUri(22)).resolves.toBe(pageUrl(22));

      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({
          contentKey: "qcf_font:page:22",
          errorCode: "network_error",
          errorMessage: `QCF font unavailable: ${pageUrl(22)}`,
        }),
      );
    });
  });
});
