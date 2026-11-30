import { Linking, PermissionsAndroid } from "react-native";

import { type PlatformOverrides, setPlatform } from "@/test-support/platform";

jest.mock("./native", () => ({
  nearbyAuthorizationStatus: jest.fn(() => "notDetermined"),
  requestNearbyAuthorization: jest.fn(async () => "granted"),
}));

import { nearbyAuthorizationStatus, requestNearbyAuthorization } from "./native";
import {
  androidNearbyPermission,
  checkNearbyPermission,
  nearbyScanNeedsLocationServices,
  openBluetoothSettings,
  openLocationSettings,
  openNearbyPermissionSettings,
  requestNearbyPermission,
} from "./permissions";

let restore: () => void = () => {};
afterEach(() => {
  restore();
  jest.restoreAllMocks();
});

function on(platform: PlatformOverrides & { Version?: number }) {
  const { Version, ...rest } = platform;
  const undo = setPlatform(rest);
  const { Platform } = require("react-native");
  const previous = Object.getOwnPropertyDescriptor(Platform, "Version");
  if (Version !== undefined) {
    Object.defineProperty(Platform, "Version", { configurable: true, get: () => Version });
  }
  restore = () => {
    if (previous) Object.defineProperty(Platform, "Version", previous);
    undo();
  };
}

describe("androidNearbyPermission", () => {
  it("uses the Android 12+ Bluetooth permissions per role", () => {
    expect(androidNearbyPermission("advertise", 31)).toBe(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
    );
    expect(androidNearbyPermission("scan", 34)).toBe(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN);
  });

  it("needs fine location only to scan on Android ≤ 11, nothing to advertise", () => {
    expect(androidNearbyPermission("scan", 30)).toBe(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    );
    expect(androidNearbyPermission("advertise", 29)).toBeNull();
  });
});

describe("Android", () => {
  it("asks for BLUETOOTH_SCAN and maps the answers", async () => {
    on({ OS: "android", Version: 33 });
    const request = jest.spyOn(PermissionsAndroid, "request");
    request.mockResolvedValueOnce(PermissionsAndroid.RESULTS.GRANTED);
    expect(await requestNearbyPermission("scan")).toBe("granted");
    expect(request).toHaveBeenLastCalledWith(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN);
    request.mockResolvedValueOnce(PermissionsAndroid.RESULTS.DENIED);
    expect(await requestNearbyPermission("scan")).toBe("denied");
    request.mockResolvedValueOnce(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
    expect(await requestNearbyPermission("scan")).toBe("blocked");
  });

  it("treats an unchecked permission as askable and skips advertise on Android ≤ 11", async () => {
    on({ OS: "android", Version: 30 });
    jest.spyOn(PermissionsAndroid, "check").mockResolvedValue(false);
    expect(await checkNearbyPermission("scan")).toBe("notDetermined");
    expect(await checkNearbyPermission("advertise")).toBe("granted");
    expect(nearbyScanNeedsLocationServices(30)).toBe(true);
    expect(nearbyScanNeedsLocationServices(31)).toBe(false);
  });

  it("opens the system Bluetooth screen", async () => {
    on({ OS: "android", Version: 34 });
    const send = jest.spyOn(Linking, "sendIntent").mockResolvedValue(undefined);
    expect(await openBluetoothSettings()).toBe(true);
    expect(send).toHaveBeenCalledWith("android.settings.BLUETOOTH_SETTINGS");
  });
});

describe("iOS", () => {
  it("maps CoreBluetooth authorization; a denial can't be re-asked", async () => {
    on({ OS: "ios" });
    jest.mocked(nearbyAuthorizationStatus).mockReturnValueOnce("notDetermined");
    expect(await checkNearbyPermission("scan")).toBe("notDetermined");
    jest.mocked(nearbyAuthorizationStatus).mockReturnValueOnce("denied");
    expect(await checkNearbyPermission("advertise")).toBe("blocked");
    jest.mocked(requestNearbyAuthorization).mockResolvedValueOnce("denied");
    expect(await requestNearbyPermission("scan")).toBe("blocked");
    expect(await openBluetoothSettings()).toBe(false);
  });
});

it("is blocked on web", async () => {
  on({ OS: "web" });
  expect(await checkNearbyPermission("scan")).toBe("blocked");
  expect(await requestNearbyPermission("scan")).toBe("blocked");
});

describe("Android edge cases", () => {
  it.each([
    ["a numeric string", "30", PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION],
    ["an unparsable string", "unknown", PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION],
    ["a number", 33, PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN],
  ])("reads the API level from %s", (_label, version, expected) => {
    on({ OS: "android", Version: version as never });
    expect(androidNearbyPermission("scan")).toBe(expected);
  });

  it("reads the device API level for the location-services rule", () => {
    on({ OS: "android", Version: 30 });
    expect(nearbyScanNeedsLocationServices()).toBe(true);
    restore();
    on({ OS: "ios" });
    expect(nearbyScanNeedsLocationServices(30)).toBe(false);
  });

  it("reports a held permission and treats a failed check as askable", async () => {
    on({ OS: "android", Version: 34 });
    const check = jest.spyOn(PermissionsAndroid, "check").mockResolvedValueOnce(true);
    expect(await checkNearbyPermission("advertise")).toBe("granted");
    check.mockRejectedValueOnce(new Error("no activity"));
    expect(await checkNearbyPermission("advertise")).toBe("notDetermined");
  });

  it("needs no prompt to advertise on Android ≤ 11 and denies when the prompt throws", async () => {
    on({ OS: "android", Version: 29 });
    const request = jest.spyOn(PermissionsAndroid, "request");
    expect(await requestNearbyPermission("advertise")).toBe("granted");
    expect(request).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new Error("no activity"));
    expect(await requestNearbyPermission("scan")).toBe("denied");
  });

  it("returns false when the Bluetooth screen can't open", async () => {
    on({ OS: "android", Version: 34 });
    jest.spyOn(Linking, "sendIntent").mockRejectedValueOnce(new Error("no activity"));
    expect(await openBluetoothSettings()).toBe(false);
  });

  it("opens location settings, falling back to the app settings", async () => {
    on({ OS: "android", Version: 30 });
    const send = jest.spyOn(Linking, "sendIntent").mockResolvedValueOnce(undefined);
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    settings.mockClear();
    send.mockClear();
    await openLocationSettings();
    expect(send).toHaveBeenCalledWith("android.settings.LOCATION_SOURCE_SETTINGS");
    expect(settings).not.toHaveBeenCalled();

    send.mockRejectedValueOnce(new Error("no activity"));
    await openLocationSettings();
    expect(settings).toHaveBeenCalledTimes(1);
  });
});

describe("iOS edge cases", () => {
  it("reports granted Bluetooth and a granted prompt", async () => {
    on({ OS: "ios" });
    jest.mocked(nearbyAuthorizationStatus).mockReturnValueOnce("granted");
    expect(await checkNearbyPermission("scan")).toBe("granted");
    jest.mocked(requestNearbyAuthorization).mockResolvedValueOnce("granted");
    expect(await requestNearbyPermission("scan")).toBe("granted");
  });

  it("never opens location settings", async () => {
    on({ OS: "ios" });
    const send = jest.spyOn(Linking, "sendIntent");
    send.mockClear();
    await openLocationSettings();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("openNearbyPermissionSettings", () => {
  it("opens the app settings and swallows a failure", async () => {
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValueOnce(undefined);
    settings.mockClear();
    await openNearbyPermissionSettings();
    expect(settings).toHaveBeenCalledTimes(1);
    settings.mockRejectedValueOnce(new Error("no settings app"));
    await expect(openNearbyPermissionSettings()).resolves.toBeUndefined();
  });
});
