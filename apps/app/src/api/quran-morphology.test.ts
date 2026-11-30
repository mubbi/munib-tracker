import { fetchMorphology, readCachedMorphology } from "@/api/quran-morphology";
import {
  deleteStoredMorphology,
  downloadMorphologyFrom,
  readStoredMorphology,
} from "@/lib/quran-morphology/raw-store";
import {
  MorphologyError,
  QAC_MORPHOLOGY,
  verifyMorphologyTextChunked,
} from "@/lib/quran-morphology/source";
import { captureAppException } from "@/lib/sentry";

jest.mock("@/lib/quran-morphology/raw-store", () => ({
  readStoredMorphology: jest.fn(),
  deleteStoredMorphology: jest.fn(async () => {}),
  downloadMorphologyFrom: jest.fn(),
}));

jest.mock("@/lib/quran-morphology/source", () => ({
  ...jest.requireActual("@/lib/quran-morphology/source"),
  verifyMorphologyTextChunked: jest.fn(),
}));

jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));

const readStored = jest.mocked(readStoredMorphology);
const deleteStored = jest.mocked(deleteStoredMorphology);
const download = jest.mocked(downloadMorphologyFrom);
const verify = jest.mocked(verifyMorphologyTextChunked);
const capture = jest.mocked(captureAppException);

const yieldToUi = async () => {};
const [MIRROR_0, MIRROR_1] = QAC_MORPHOLOGY.sources;

beforeEach(() => {
  jest.clearAllMocks();
  readStored.mockResolvedValue(null);
  verify.mockImplementation(async (text) => `verified:${text}`);
});

describe("readCachedMorphology", () => {
  it("returns null when there is no device copy", async () => {
    await expect(readCachedMorphology(yieldToUi)).resolves.toBeNull();
    expect(verify).not.toHaveBeenCalled();
  });

  it("returns the verified text of the device copy", async () => {
    readStored.mockResolvedValue("raw");
    await expect(readCachedMorphology(yieldToUi)).resolves.toBe("verified:raw");
    expect(verify).toHaveBeenCalledWith("raw", yieldToUi);
    expect(deleteStored).not.toHaveBeenCalled();
  });

  it("deletes a copy that fails the hash and reports it with mirror -1", async () => {
    readStored.mockResolvedValue("bad");
    const error = new MorphologyError("morphology-hash");
    verify.mockRejectedValue(error);
    await expect(readCachedMorphology(yieldToUi)).rejects.toBe(error);
    expect(deleteStored).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(error, {
      tags: { area: "quran-roots", code: "morphology-hash", mirror: "-1" },
    });
  });

  it("deletes the copy but does not report a non-morphology error", async () => {
    readStored.mockResolvedValue("bad");
    const error = new Error("boom");
    verify.mockRejectedValue(error);
    await expect(readCachedMorphology(yieldToUi)).rejects.toBe(error);
    expect(deleteStored).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe("fetchMorphology", () => {
  it("serves the verified device copy without downloading", async () => {
    readStored.mockResolvedValue("cached");
    await expect(fetchMorphology({ yieldToUi })).resolves.toBe("verified:cached");
    expect(download).not.toHaveBeenCalled();
  });

  it("falls through to a download when the cached copy fails verification", async () => {
    readStored.mockResolvedValue("bad");
    verify.mockRejectedValueOnce(new MorphologyError("morphology-hash"));
    download.mockResolvedValue("fresh");
    await expect(fetchMorphology({ yieldToUi })).resolves.toBe("verified:fresh");
    expect(download).toHaveBeenCalledWith(MIRROR_0, expect.any(Function), { cancelled: false });
  });

  it("passes progress, signal and verifying callbacks through to the first mirror", async () => {
    const onProgress = jest.fn();
    const onVerifying = jest.fn();
    const signal = { cancelled: false };
    download.mockResolvedValue("fresh");
    await expect(fetchMorphology({ yieldToUi, onProgress, onVerifying, signal })).resolves.toBe(
      "verified:fresh",
    );
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(MIRROR_0, onProgress, signal);
    expect(onVerifying).toHaveBeenCalledTimes(1);
  });

  it("uses a no-op progress callback when none is given", async () => {
    download.mockImplementation(async (_url, progress) => {
      progress({ bytesDone: 1, bytesTotal: 2 });
      return "fresh";
    });
    await expect(fetchMorphology({ yieldToUi })).resolves.toBe("verified:fresh");
  });

  it("throws download-cancelled before any mirror when already cancelled", async () => {
    await expect(fetchMorphology({ yieldToUi, signal: { cancelled: true } })).rejects.toMatchObject(
      { code: "download-cancelled" },
    );
    expect(download).not.toHaveBeenCalled();
  });

  it("rethrows a cancellation from the download without trying the next mirror", async () => {
    download.mockRejectedValue(new MorphologyError("download-cancelled"));
    await expect(fetchMorphology({ yieldToUi })).rejects.toMatchObject({
      code: "download-cancelled",
    });
    expect(download).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
  });

  it("tries the second mirror after a plain Error and wraps it as download-failed", async () => {
    download.mockRejectedValueOnce(new Error("socket hang up")).mockResolvedValueOnce("second");
    await expect(fetchMorphology({ yieldToUi })).resolves.toBe("verified:second");
    expect(download).toHaveBeenLastCalledWith(MIRROR_1, expect.any(Function), {
      cancelled: false,
    });
    const [reported, context] = capture.mock.calls[0] ?? [];
    expect(reported).toBeInstanceOf(MorphologyError);
    expect((reported as MorphologyError).message).toBe("download-failed: socket hang up");
    expect(context).toEqual({
      tags: { area: "quran-roots", code: "download-failed", mirror: "0" },
    });
  });

  it("wraps a non-Error rejection as download-failed without a detail", async () => {
    download.mockRejectedValue(undefined);
    await expect(fetchMorphology({ yieldToUi })).rejects.toMatchObject({
      code: "download-failed",
      message: "download-failed",
    });
  });

  it("does not report no-connection failures and throws the last one", async () => {
    download.mockRejectedValue(new MorphologyError("no-connection"));
    await expect(fetchMorphology({ yieldToUi })).rejects.toMatchObject({ code: "no-connection" });
    expect(download).toHaveBeenCalledTimes(2);
    expect(capture).not.toHaveBeenCalled();
  });

  it("deletes a downloaded copy that fails the hash and keeps the hash error over a later network error", async () => {
    download
      .mockResolvedValueOnce("corrupt")
      .mockRejectedValueOnce(new MorphologyError("no-connection"));
    verify.mockRejectedValueOnce(new MorphologyError("morphology-hash"));
    await expect(fetchMorphology({ yieldToUi })).rejects.toMatchObject({
      code: "morphology-hash",
    });
    expect(deleteStored).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(expect.any(MorphologyError), {
      tags: { area: "quran-roots", code: "morphology-hash", mirror: "0" },
    });
  });
});
