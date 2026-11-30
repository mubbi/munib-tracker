const { AndroidConfig, withAndroidManifest } = require("@expo/config-plugins");

/**
 * Leanback manifest hardening for Android TV / Fire TV (`EXPO_TV=1` only).
 *
 * 1. `configChanges` on MainActivity gains `navigation` (Expo's template already
 *    has `keyboard|keyboardHidden`). Bluetooth remotes and gamepads sleep and
 *    reconnect; without these the activity is destroyed and recreated mid-use,
 *    dropping navigation state ("Handle TV controllers" — Android TV docs).
 * 2. Hardware TVs commonly lack is declared `required="false"` so Google Play and
 *    the Amazon Appstore never filter the Leanback build out ("Declare hardware
 *    requirements for TV"; Fire TV device filtering). `@react-native-tvos/config-tv`
 *    already handles touchscreen / faketouch, and `withAndroidOptionalHardware`
 *    handles wifi / camera / microphone / location.
 */
const TV_CONFIG_CHANGES = ["keyboard", "keyboardHidden", "navigation"];

const TV_OPTIONAL_FEATURES = [
  "android.hardware.telephony",
  "android.hardware.bluetooth",
  "android.hardware.bluetooth_le",
  "android.hardware.nfc",
  "android.hardware.sensor.accelerometer",
  "android.hardware.sensor.compass",
  "android.hardware.sensor.gyroscope",
  "android.hardware.screen.portrait",
];

function mergeConfigChanges(current) {
  const parts = String(current ?? "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const change of TV_CONFIG_CHANGES) {
    if (!parts.includes(change)) parts.push(change);
  }
  return parts.join("|");
}

/** `munib-tv-home`'s exported receiver (declared in the module's library manifest). */
const TV_HOME_RECEIVER = "expo.modules.munibtvhome.TvHomeReceiver";

/** Signature-level permission guarding {@link TV_HOME_RECEIVER} (MOB-SEC-13). */
function tvHomePermissionName(packageName) {
  return `${packageName}.permission.TV_HOME_BROADCAST`;
}

/**
 * MOB-SEC-13 (UNTESTED ON DEVICE): `TvHomeReceiver` is exported (BOOT_COMPLETED,
 * INITIALIZE_PROGRAMS) and any app could poke it. Require a signature permission
 * this app defines and holds. The system server sends BOOT_COMPLETED and always
 * passes permission checks; the app's own REFRESH alarm runs as this app, which
 * holds the permission. A third-party sender — including a TV launcher's
 * INITIALIZE_PROGRAMS, since no public documentation names a permission that
 * sender holds — is refused: the default channel is then published on first
 * launch instead of right after install. Merged over the library manifest entry
 * (`tools:node="merge"`), so the module's intent filters stay.
 */
function applyTvHomeReceiverPermission(manifest, packageName) {
  if (!packageName) return manifest;
  const permission = tvHomePermissionName(packageName);
  const root = manifest.manifest;
  root.$ = root.$ ?? {};
  root.$["xmlns:tools"] = root.$["xmlns:tools"] ?? "http://schemas.android.com/tools";

  const defined = Array.isArray(root.permission) ? root.permission : [];
  if (!defined.some((p) => p.$?.["android:name"] === permission)) {
    defined.push({
      $: { "android:name": permission, "android:protectionLevel": "signature" },
    });
  }
  root.permission = defined;

  const used = Array.isArray(root["uses-permission"]) ? root["uses-permission"] : [];
  if (!used.some((p) => p.$?.["android:name"] === permission)) {
    used.push({ $: { "android:name": permission } });
  }
  root["uses-permission"] = used;

  // The one <application> element (fixtures don't name it ".MainApplication").
  const app = root.application?.[0];
  if (!app) return manifest;
  const receivers = Array.isArray(app.receiver) ? app.receiver : [];
  const entry = {
    $: {
      "android:name": TV_HOME_RECEIVER,
      "android:exported": "true",
      "android:permission": permission,
      "tools:node": "merge",
    },
  };
  const index = receivers.findIndex((r) => r.$?.["android:name"] === TV_HOME_RECEIVER);
  if (index === -1) receivers.push(entry);
  else receivers[index] = { ...receivers[index], $: { ...receivers[index].$, ...entry.$ } };
  app.receiver = receivers;
  return manifest;
}

function applyTvManifest(manifest, packageName) {
  applyTvHomeReceiverPermission(manifest, packageName);
  const activity = AndroidConfig.Manifest.getMainActivity(manifest);
  if (activity) {
    activity.$["android:configChanges"] = mergeConfigChanges(activity.$["android:configChanges"]);
  }

  const features = Array.isArray(manifest.manifest["uses-feature"])
    ? manifest.manifest["uses-feature"]
    : [];
  for (const name of TV_OPTIONAL_FEATURES) {
    const existing = features.find((f) => f.$?.["android:name"] === name);
    if (existing) existing.$["android:required"] = "false";
    else features.push({ $: { "android:name": name, "android:required": "false" } });
  }
  manifest.manifest["uses-feature"] = features;
  return manifest;
}

function withTvAndroidManifest(config) {
  return withAndroidManifest(config, (config) => {
    config.modResults = applyTvManifest(config.modResults, config.android?.package);
    return config;
  });
}

module.exports = withTvAndroidManifest;
module.exports.applyTvManifest = applyTvManifest;
module.exports.TV_HOME_RECEIVER = TV_HOME_RECEIVER;
module.exports.tvHomePermissionName = tvHomePermissionName;
module.exports.mergeConfigChanges = mergeConfigChanges;
module.exports.TV_OPTIONAL_FEATURES = TV_OPTIONAL_FEATURES;
