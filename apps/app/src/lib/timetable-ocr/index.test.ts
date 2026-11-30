import type { OcrResult } from "@munib-tracker/shared/timetable-parser";

import { computeLocationPrayerTimes } from "@/lib/location";
import { deletePath } from "@/lib/native-file-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { usePlatformSwitch } from "@/test-support/platform";

import { calculatedTimesFor, discardPhoto, readMarkedTime } from "./index";
import { readRegion } from "./recognize";

jest.mock("./recognize", () => ({
  ...jest.requireActual("./recognize"),
  readRegion: jest.fn(async () => null),
}));
jest.mock("@/lib/native-file-store", () => ({
  ...jest.requireActual("@/lib/native-file-store"),
  deletePath: jest.fn(),
}));
jest.mock("@/lib/location", () => {
  const actual = jest.requireActual("@/lib/location");
  return { ...actual, computeLocationPrayerTimes: jest.fn(actual.computeLocationPrayerTimes) };
});

const RECT = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
/** One "5:30" token in the middle of a 1000×1000 photo. */
const OCR: OcrResult = {
  tokens: [{ text: "5:30", conf: 0.9, box: { x: 460, y: 480, w: 80, h: 40 } }],
  width: 1000,
  height: 1000,
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe("readMarkedTime", () => {
  it("prefers a fresh read of the marked area", async () => {
    jest.mocked(readRegion).mockResolvedValueOnce("6:15");
    await expect(readMarkedTime("blob:photo", OCR, RECT)).resolves.toBe("6:15");
    expect(readRegion).toHaveBeenCalledWith("blob:photo", RECT);
  });

  it("falls back to the full-photo tokens when the area read finds nothing", async () => {
    await expect(readMarkedTime("blob:photo", OCR, RECT)).resolves.toBe("5:30");
  });

  it("falls back to the full-photo tokens when the area read fails", async () => {
    jest.mocked(readRegion).mockRejectedValueOnce(new Error("worker crashed"));
    await expect(readMarkedTime("blob:photo", OCR, RECT)).resolves.toBe("5:30");
  });

  it("uses only the tokens when there is no photo to re-read", async () => {
    await expect(readMarkedTime(null, OCR, RECT)).resolves.toBe("5:30");
    expect(readRegion).not.toHaveBeenCalled();
    await expect(readMarkedTime(null, null, RECT)).resolves.toBeNull();
  });
});

describe("calculatedTimesFor — caching and bad input", () => {
  const location = buildStoredLocation({ timeZone: "Europe/London" });

  it("computes each date once", () => {
    const calc = calculatedTimesFor(location);
    const first = calc?.("2026-11-24");
    expect(calc?.("2026-11-24")).toBe(first);
    expect(computeLocationPrayerTimes).toHaveBeenCalledTimes(1);
  });

  it.each(["not-a-date", "2026-00-05", "2026-11-00", ""])("has no times for %j", (key) => {
    const calc = calculatedTimesFor(location);
    expect(calc?.(key)).toBeNull();
    expect(computeLocationPrayerTimes).not.toHaveBeenCalled();
  });

  it("has no times when the calculation is invalid for that day", () => {
    const valid = jest
      .requireActual("@/lib/location")
      .computeLocationPrayerTimes(location, new Date(2026, 10, 24, 12));
    jest.mocked(computeLocationPrayerTimes).mockReturnValueOnce({
      ...valid,
      isha: new Date(Number.NaN),
    });
    expect(calculatedTimesFor(location)?.("2026-11-24")).toBeNull();
  });
});

describe("discardPhoto", () => {
  const onPlatform = usePlatformSwitch();

  it("does nothing without a photo", () => {
    onPlatform({ OS: "ios" });
    discardPhoto(null);
    discardPhoto(undefined);
    expect(deletePath).not.toHaveBeenCalled();
  });

  it("deletes the app's file copy on native", () => {
    onPlatform({ OS: "android" });
    discardPhoto("file:///cache/picked.jpg");
    expect(deletePath).toHaveBeenCalledWith("file:///cache/picked.jpg");
  });

  it("never deletes a non-file URI on native", () => {
    onPlatform({ OS: "ios" });
    discardPhoto("ph://gallery-asset");
    expect(deletePath).not.toHaveBeenCalled();
  });

  it("swallows a delete that fails (already gone)", () => {
    onPlatform({ OS: "ios" });
    jest.mocked(deletePath).mockImplementationOnce(() => {
      throw new Error("missing");
    });
    expect(() => discardPhoto("file:///cache/gone.jpg")).not.toThrow();
  });

  it("only revokes blob URLs on web", () => {
    onPlatform({ OS: "web" });
    const revoke = jest.fn();
    const previous = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      discardPhoto("blob:http://localhost/abc");
      discardPhoto("data:image/png;base64,AAAA");
      discardPhoto("file:///cache/picked.jpg");
    } finally {
      URL.revokeObjectURL = previous;
    }
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:http://localhost/abc");
    expect(deletePath).not.toHaveBeenCalled();
  });
});
