jest.mock("@expo/config-plugins", () => ({
  createRunOncePlugin: (plugin) => plugin,
  withAndroidManifest: (config, action) => {
    const result = action({ ...config, modResults: config.__manifest });
    return { ...config, __manifest: result.modResults };
  },
}));

const plugin = require("./app.plugin");

const { applyNearbyIos, applyNearbyAndroidManifest, DEFAULT_BLUETOOTH_USAGE, FINE_LOCATION_ENTRY } =
  plugin;

const FINE = "android.permission.ACCESS_FINE_LOCATION";
const COARSE = "android.permission.ACCESS_COARSE_LOCATION";

function permission(out, name) {
  return out.manifest["uses-permission"].filter((p) => p.$["android:name"] === name);
}

function manifest(extra = {}) {
  return { manifest: { $: {}, "uses-permission": [], application: [{}], ...extra } };
}

describe("munib-nearby config plugin (NF-3.25)", () => {
  it("adds only the Bluetooth usage string on iOS — no background modes", () => {
    const ios = applyNearbyIos({
      bundleIdentifier: "app.munibtracker",
      infoPlist: { UIBackgroundModes: ["remote-notification"] },
    });
    expect(ios).toMatchSnapshot();
    expect(ios.infoPlist.UIBackgroundModes).toEqual(["remote-notification"]);
    expect(ios.infoPlist.NSBluetoothAlwaysUsageDescription).toBe(DEFAULT_BLUETOOTH_USAGE);
  });

  it("keeps an existing iOS usage string", () => {
    const ios = applyNearbyIos({ infoPlist: { NSBluetoothAlwaysUsageDescription: "Mine" } });
    expect(ios.infoPlist.NSBluetoothAlwaysUsageDescription).toBe("Mine");
  });

  it("declares Android 12+ scan (neverForLocation) / advertise, legacy perms capped at 30, BLE optional", () => {
    const once = applyNearbyAndroidManifest(manifest());
    const twice = applyNearbyAndroidManifest(once);
    expect(twice.manifest).toMatchSnapshot();
    expect(twice.manifest["uses-permission"]).toHaveLength(5);
    expect(twice.manifest["uses-feature"]).toEqual([
      { $: { "android:name": "android.hardware.bluetooth_le", "android:required": "false" } },
    ]);
  });

  it("caps fine location at API 30 (BLE scan only) and replaces expo-location's uncapped entry", () => {
    const coarse = { $: { "android:name": COARSE } };
    const out = applyNearbyAndroidManifest(
      manifest({ "uses-permission": [{ $: { "android:name": FINE } }, coarse] }),
    );
    expect(permission(out, FINE)).toEqual([{ $: FINE_LOCATION_ENTRY }]);
    expect(FINE_LOCATION_ENTRY).toEqual({
      "android:name": FINE,
      "android:maxSdkVersion": "30",
      "tools:node": "replace",
    });
    // Approximate location (Salah times, qibla, miqat) stays uncapped on every API level.
    expect(permission(out, COARSE)).toEqual([coarse]);
  });

  it("declares capped fine location even when no library added it yet", () => {
    const out = applyNearbyAndroidManifest(manifest());
    expect(permission(out, FINE)).toEqual([{ $: FINE_LOCATION_ENTRY }]);
  });

  it("never adds BLUETOOTH_CONNECT or background location", () => {
    const text = JSON.stringify(applyNearbyAndroidManifest(manifest()));
    expect(text).not.toContain("BLUETOOTH_CONNECT");
    expect(text).not.toContain("ACCESS_BACKGROUND_LOCATION");
  });

  it("keeps another library's existing declaration instead of duplicating it", () => {
    const legacy = { $: { "android:name": "android.permission.BLUETOOTH" } };
    const out = applyNearbyAndroidManifest(manifest({ "uses-permission": [legacy] }));
    const names = out.manifest["uses-permission"].map((p) => p.$["android:name"]);
    expect(names.filter((n) => n === "android.permission.BLUETOOTH")).toHaveLength(1);
    expect(out.manifest["uses-permission"][0]).toBe(legacy);
  });

  it("wires both through the plugin entry point", () => {
    const out = plugin({ ios: {}, __manifest: manifest() }, { bluetoothUsage: "Custom" });
    expect(out.ios.infoPlist.NSBluetoothAlwaysUsageDescription).toBe("Custom");
    expect(out.__manifest.manifest["uses-permission"]).toHaveLength(5);
  });
});
