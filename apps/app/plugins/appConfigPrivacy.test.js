const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

/**
 * D53 (SecureStore backup) and D54 (iOS privacy manifests): guard the app config and the
 * per-extension `PrivacyInfo.xcprivacy` files so a new target or a config refactor can't
 * silently drop them.
 */
const appRoot = join(__dirname, "..");
const appJson = require("../app.json");
const resolveConfig = require("../app.config.js");

function evaluate(tv) {
  const previous = process.env.EXPO_TV;
  if (tv) process.env.EXPO_TV = "1";
  else delete process.env.EXPO_TV;
  try {
    return resolveConfig({ config: structuredClone(appJson.expo) });
  } finally {
    if (previous === undefined) delete process.env.EXPO_TV;
    else process.env.EXPO_TV = previous;
  }
}

function pluginEntry(config, name) {
  return config.plugins.find((entry) => (Array.isArray(entry) ? entry[0] : entry) === name);
}

function userDefaultsReasons(config) {
  const entry = config.ios.privacyManifests.NSPrivacyAccessedAPITypes.find(
    (type) => type.NSPrivacyAccessedAPIType === "NSPrivacyAccessedAPICategoryUserDefaults",
  );
  return entry?.NSPrivacyAccessedAPITypeReasons;
}

describe("app config: SecureStore backup (D53)", () => {
  it.each([false, true])(
    "owns the backup rules in withBackupRules, with expo-secure-store's own rules off (tv=%p)",
    (tv) => {
      const config = evaluate(tv);
      const entry = pluginEntry(config, "expo-secure-store");
      expect(entry).toBeDefined();
      // Its rules would overwrite ours (and they leave the AsyncStorage database out).
      const options = Array.isArray(entry) ? (entry[1] ?? {}) : {};
      expect(options.configureAndroidBackup).toBe(false);
      expect(pluginEntry(config, "./plugins/withBackupRules.cjs")).toBeDefined();
    },
  );
});

describe("withBackupRules: secrets out, worship data in", () => {
  const {
    applyBackupInfoPlist,
    applyBackupManifest,
    backupRulesXml,
    dataExtractionRulesXml,
    EXCLUDED_SHAREDPREFS,
  } = require("./withBackupRules.cjs");

  const manifest = () => ({
    manifest: {
      $: {},
      application: [{ $: { "android:name": ".MainApplication" } }],
    },
  });

  it("points the application at both rule files (idempotent)", () => {
    const once = applyBackupManifest(manifest());
    const twice = applyBackupManifest(JSON.parse(JSON.stringify(once)));
    expect(twice).toEqual(once);
    expect(once.manifest.application[0].$).toMatchObject({
      "android:allowBackup": "true",
      "android:fullBackupContent": "@xml/munib_backup_rules",
      "android:dataExtractionRules": "@xml/munib_data_extraction_rules",
    });
  });

  it("excludes SecureStore and the device-local command queue from every rule set", () => {
    expect(EXCLUDED_SHAREDPREFS).toEqual(["SecureStore", "munib_external_commands"]);
    const extraction = dataExtractionRulesXml();
    for (const section of ["cloud-backup", "device-transfer"]) {
      const body = extraction.split(`<${section}>`)[1]?.split(`</${section}>`)[0] ?? "";
      for (const name of EXCLUDED_SHAREDPREFS) {
        expect(body).toContain(`<exclude domain="sharedpref" path="${name}.xml" />`);
        expect(body).toContain(`<exclude domain="sharedpref" path="${name}" />`);
      }
      // AsyncStorage (worship data) is in; files/ (caches, downloads) is not listed.
      expect(body).toContain('<include domain="database" path="." />');
      expect(body).not.toContain('domain="file"');
    }
    const legacy = backupRulesXml();
    expect(legacy).toContain('<exclude domain="sharedpref" path="SecureStore.xml" />');
    expect(legacy).toContain('<include domain="database" path="." />');
  });

  it("lets iOS back up AsyncStorage (Keychain secrets are ThisDeviceOnly)", () => {
    expect(applyBackupInfoPlist({ CFBundleName: "x" })).toEqual({
      CFBundleName: "x",
      RCTAsyncStorageExcludeFromBackup: false,
    });
    const secureStore = readFileSync(join(appRoot, "src/lib/storage/safe-secure-store.ts"), "utf8");
    expect(secureStore).toContain("keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY");
  });
});

describe("app config: iOS privacy manifest (D54)", () => {
  it("declares UserDefaults for the app and its App Group on phone builds", () => {
    expect(userDefaultsReasons(evaluate(false))).toEqual(["CA92.1", "1C8F.1"]);
  });

  it("declares only the app's own defaults on tvOS (no App Group)", () => {
    expect(userDefaultsReasons(evaluate(true))).toEqual(["CA92.1"]);
  });
});

describe("app config: TV permission strip (MOB-SEC-12)", () => {
  const unusedOnTv = [
    "android.permission.SYSTEM_ALERT_WINDOW",
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
  ];

  it("blocks the overlay and legacy storage permissions on TV builds", () => {
    expect(evaluate(true).android.blockedPermissions).toEqual(expect.arrayContaining(unusedOnTv));
  });

  it("keeps the app.json blocked permissions on TV too", () => {
    expect(evaluate(true).android.blockedPermissions).toEqual(
      expect.arrayContaining(appJson.expo.android.blockedPermissions),
    );
  });

  it("leaves phone builds alone (focus lock needs the overlay)", () => {
    const blocked = evaluate(false).android.blockedPermissions ?? [];
    for (const permission of unusedOnTv) expect(blocked).not.toContain(permission);
  });
});

describe("Apple extension targets (D54)", () => {
  const targetsDir = join(appRoot, "targets");
  const targets = readdirSync(targetsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "_shared")
    .map((entry) => entry.name);

  it("finds the extension targets", () => {
    expect(targets.length).toBeGreaterThan(0);
  });

  it.each(targets)("%s ships a PrivacyInfo.xcprivacy declaring App Group defaults", (target) => {
    const file = join(targetsDir, target, "PrivacyInfo.xcprivacy");
    expect(existsSync(file)).toBe(true);
    const xml = readFileSync(file, "utf8");
    expect(xml).toContain("<string>NSPrivacyAccessedAPICategoryUserDefaults</string>");
    expect(xml).toContain("<string>1C8F.1</string>");
    expect(xml).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  });

  it("keeps PrivacyInfo.xcprivacy out of targets/_shared (linked into the main app too)", () => {
    expect(existsSync(join(targetsDir, "_shared", "PrivacyInfo.xcprivacy"))).toBe(false);
  });
});
