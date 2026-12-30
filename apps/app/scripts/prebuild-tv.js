#!/usr/bin/env node
/**
 * TV prebuild (Apple TV / Android TV) with Munib Tracker version sync.
 *
 * Sets EXPO_TV=1 so @react-native-tvos/config-tv rewrites native projects for
 * tvOS + Leanback, and so app.config.js omits phone-only plugins (widgets,
 * Watch, Wear, App Intents, quick actions).
 *
 * Switching TV ↔ phone always needs --clean. Usage:
 *   node scripts/prebuild-tv.js [--clean] [--platform android|ios]
 *   (default: both platforms)
 *   --fireos   Fire TV / Amazon Appstore variant (Android only): EXPO_FIREOS_* version keys
 *              and an optional Leanback feature
 */
const path = require("node:path");
const {
  loadAppEnv,
  assertVersionEnv,
  logReleaseVersionSummary,
} = require("./lib/release-app-env.cjs");
const { preparePlatformRelease } = require("./lib/platform-versions.cjs");
const {
  syncAndroidVersionName,
  syncAndroidVersionCode,
} = require("./lib/sync-android-versions.cjs");
const { syncIosBuildNumber, syncIosMarketingVersion } = require("./ios-native");
const {
  DEFAULT_APP_ROOT,
  runStep,
  stopGradleDaemon,
  prepareWindowsAndroidBuild,
} = require("./lib/native-script-utils.cjs");

const { enableFireOsEnv } = require("./lib/tv-native-project.cjs");

const appRoot = DEFAULT_APP_ROOT;
const androidDir = path.join(appRoot, "android");
const iosDir = path.join(appRoot, "ios");

const isFireOs = process.argv.includes("--fireos");
if (isFireOs) enableFireOsEnv();

loadAppEnv(appRoot);
assertVersionEnv({ tv: true, fireos: isFireOs });

const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--fireos");
const isClean = rawArgs.includes("--clean");
const platformIdx = rawArgs.indexOf("--platform");
const platformArg = platformIdx >= 0 && rawArgs[platformIdx + 1] ? rawArgs[platformIdx + 1] : null;
if (isFireOs && platformArg !== "android") {
  console.error("\n--fireos needs --platform android.\n");
  process.exit(1);
}
const platforms =
  platformArg === "android" || platformArg === "ios" ? [platformArg] : ["android", "ios"];

const passthrough = rawArgs.filter((arg, i) => {
  if (arg === "--platform") return false;
  if (platformIdx >= 0 && i === platformIdx + 1) return false;
  return true;
});

const androidPlatform = isFireOs ? "fireos" : "android-tv";
const tvEnv = {
  ...process.env,
  EXPO_TV: "1",
};

for (const platform of platforms) {
  if (platform === "android") stopGradleDaemon(appRoot);

  const expoArgs = ["exec", "expo", "prebuild", "--platform", platform, ...passthrough];
  const prebuildEnv = {
    ...tvEnv,
    EXPO_PREBUILD_PLATFORM: platform,
  };

  runStep(`Expo prebuild (TV / ${platform})`, "pnpm", expoArgs, { env: prebuildEnv });

  if (platform === "android") {
    const { marketingVersion, versionCode, versionEnvKey, buildEnvKey } = preparePlatformRelease(
      androidPlatform,
      appRoot,
    );
    syncAndroidVersionName(androidDir, marketingVersion, {
      strict: false,
      envKey: versionEnvKey,
    });
    syncAndroidVersionCode(androidDir, {
      strict: false,
      versionCode,
      envKey: buildEnvKey,
    });
    prepareWindowsAndroidBuild(appRoot);
  }

  if (platform === "ios") {
    if (isClean && process.platform === "darwin") {
      // EXPO_TV=1 so react-native.config.js applies the TV autolinking excludes
      // during pod-install codegen (otherwise RCTModuleProviders / the Fabric
      // components provider list phone-only modules like RNCWebView).
      runStep("pod install (post-clean TV prebuild)", "pod", ["install"], {
        cwd: iosDir,
        env: tvEnv,
        shell: false,
      });
    }
    const { marketingVersion, buildNumber, versionEnvKey, buildEnvKey } = preparePlatformRelease(
      "tvos",
      appRoot,
    );
    syncIosMarketingVersion(marketingVersion, { strict: false, envKey: versionEnvKey });
    syncIosBuildNumber(buildNumber, { strict: false, envKey: buildEnvKey });
  }
}

logReleaseVersionSummary(appRoot, {
  activePlatform:
    platforms.length === 1 ? (platforms[0] === "android" ? androidPlatform : "tvos") : null,
});

console.log(
  "\nDone. TV native project generated with EXPO_TV=1." +
    "\nRevert to phone: unset EXPO_TV and run pnpm cleanbuild:app:android / cleanbuild:app:ios.",
);
