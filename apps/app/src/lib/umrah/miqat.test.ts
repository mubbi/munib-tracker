import { nearestMiqat } from "@munib-tracker/shared/utils";
import * as Location from "expo-location";

import { checkMiqatProximity, MIQAT_POINTS } from "@/lib/umrah/miqat";
import { usePlatformSwitch } from "@/test-support/platform";

jest.mock("@munib-tracker/shared/utils", () => {
  const actual = jest.requireActual("@munib-tracker/shared/utils");
  return { ...actual, nearestMiqat: jest.fn(actual.nearestMiqat) };
});

const mocked = jest.mocked(Location);
const mockedNearest = jest.mocked(nearestMiqat);

function position(latitude: number, longitude: number): Location.LocationObject {
  return {
    coords: {
      latitude,
      longitude,
      altitude: null,
      accuracy: 10,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: 0,
  };
}

const granted = { status: "granted" } as Location.LocationPermissionResponse;
const denied = { status: "denied" } as Location.LocationPermissionResponse;
// A few km from Dhul Hulayfah (the Madinah miqat).
const NEAR_DHUL_HULAYFAH = position(24.45, 39.55);

describe("checkMiqatProximity", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.clearAllMocks();
    mocked.getForegroundPermissionsAsync.mockResolvedValue(granted);
    mocked.requestForegroundPermissionsAsync.mockResolvedValue(granted);
    mocked.getCurrentPositionAsync.mockResolvedValue(NEAR_DHUL_HULAYFAH);
    mocked.getLastKnownPositionAsync.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("bundles the five land miqats", () => {
    expect(MIQAT_POINTS.map((p) => p.id)).toContain("dhul_hulayfah");
    expect(MIQAT_POINTS).toHaveLength(5);
  });

  it("is unavailable on TV without touching location", async () => {
    onPlatform({ OS: "android", isTV: true });
    await expect(checkMiqatProximity(true)).resolves.toEqual({ status: "unavailable" });
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("prompts for permission on a user tap and reports the nearest miqat", async () => {
    const result = await checkMiqatProximity(true);
    expect(mocked.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocked.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.proximity.miqat.id).toBe("dhul_hulayfah");
    expect(result.proximity.approaching).toBe(true);
  });

  it("only reads the permission on a silent re-check", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(denied);
    await expect(checkMiqatProximity(false)).resolves.toEqual({ status: "denied" });
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mocked.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it("falls back to the last known position when the GPS fix times out", async () => {
    jest.useFakeTimers();
    mocked.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
    mocked.getLastKnownPositionAsync.mockResolvedValue(NEAR_DHUL_HULAYFAH);

    const pending = checkMiqatProximity(false);
    await jest.advanceTimersByTimeAsync(10_000);
    const result = await pending;

    expect(mocked.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
  });

  it("is unavailable when neither a fix nor a last known position exists", async () => {
    jest.useFakeTimers();
    mocked.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));

    const pending = checkMiqatProximity(false);
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toEqual({ status: "unavailable" });
  });

  it("is unavailable when no miqat can be matched", async () => {
    mockedNearest.mockReturnValueOnce(null);
    await expect(checkMiqatProximity(false)).resolves.toEqual({ status: "unavailable" });
  });

  it("is unavailable when location throws", async () => {
    mocked.getCurrentPositionAsync.mockRejectedValue(new Error("location off"));
    await expect(checkMiqatProximity(false)).resolves.toEqual({ status: "unavailable" });
  });
});
