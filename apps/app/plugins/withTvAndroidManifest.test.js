const {
  applyTvManifest,
  mergeConfigChanges,
  TV_HOME_RECEIVER,
  TV_OPTIONAL_FEATURES,
  tvHomePermissionName,
} = require("./withTvAndroidManifest.cjs");

function manifestWith({ configChanges, features = [] } = {}) {
  return {
    manifest: {
      $: {},
      "uses-feature": features,
      application: [
        {
          $: {},
          activity: [
            {
              $: {
                "android:name": ".MainActivity",
                ...(configChanges ? { "android:configChanges": configChanges } : {}),
              },
              "intent-filter": [
                {
                  action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
                  category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

describe("withTvAndroidManifest", () => {
  it("adds navigation to Expo's configChanges without duplicating entries", () => {
    expect(
      mergeConfigChanges("keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode"),
    ).toBe("keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|navigation");
    expect(mergeConfigChanges(undefined)).toBe("keyboard|keyboardHidden|navigation");
  });

  it("patches MainActivity so remote reconnects do not recreate it", () => {
    const result = applyTvManifest(manifestWith({ configChanges: "orientation" }));
    const activity = result.manifest.application[0].activity[0];
    expect(activity.$["android:configChanges"]).toBe(
      "orientation|keyboard|keyboardHidden|navigation",
    );
  });

  it("marks TV-absent hardware optional, overriding required=true", () => {
    const result = applyTvManifest(
      manifestWith({
        features: [
          { $: { "android:name": "android.hardware.telephony", "android:required": "true" } },
        ],
      }),
    );
    const features = result.manifest["uses-feature"];
    for (const name of TV_OPTIONAL_FEATURES) {
      const matches = features.filter((f) => f.$["android:name"] === name);
      expect(matches).toHaveLength(1);
      expect(matches[0].$["android:required"]).toBe("false");
    }
  });
});

describe("TvHomeReceiver permission (MOB-SEC-13)", () => {
  const PKG = "app.munibtracker";
  const PERMISSION = tvHomePermissionName(PKG);

  it("defines and holds a signature permission and requires it on the receiver", () => {
    const once = applyTvManifest(manifestWith(), PKG);
    const twice = applyTvManifest(JSON.parse(JSON.stringify(once)), PKG);
    const root = twice.manifest;
    expect(PERMISSION).toBe("app.munibtracker.permission.TV_HOME_BROADCAST");
    expect(root.permission).toEqual([
      { $: { "android:name": PERMISSION, "android:protectionLevel": "signature" } },
    ]);
    expect(root["uses-permission"].filter((p) => p.$["android:name"] === PERMISSION)).toHaveLength(
      1,
    );
    const receivers = root.application[0].receiver.filter(
      (r) => r.$["android:name"] === TV_HOME_RECEIVER,
    );
    expect(receivers).toHaveLength(1);
    expect(receivers[0].$).toMatchObject({
      "android:permission": PERMISSION,
      "android:exported": "true",
      "tools:node": "merge",
    });
    expect(root.$["xmlns:tools"]).toBe("http://schemas.android.com/tools");
  });

  it("does nothing without a package name", () => {
    const result = applyTvManifest(manifestWith());
    expect(result.manifest.permission).toBeUndefined();
    expect(result.manifest.application[0].receiver).toBeUndefined();
  });

  it("the module's library manifest still declares the receiver it overrides", () => {
    const xml = require("node:fs").readFileSync(
      require("node:path").join(
        __dirname,
        "../modules/munib-tv-home/android/src/main/AndroidManifest.xml",
      ),
      "utf8",
    );
    expect(xml).toContain(`android:name="${TV_HOME_RECEIVER}"`);
  });
});
