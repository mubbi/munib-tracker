#!/usr/bin/env node
/**
 * One-shot local Fire OS release for the Amazon Appstore (Fire TV).
 *
 * Bumps EXPO_FIREOS_VERSION_CODE in apps/app/.env (+1, Amazon-only counter), clean-prebuilds
 * the Fire OS tree, builds and verifies the signed APK, and copies it to the repo root as
 *
 *   fireos-<versionCode>-<versionName>.apk   e.g. fireos-2-1.1.0.apk
 *
 * Usage (from the repo root):
 *   pnpm release:app:fireos:all              # versionCode = current + 1
 *   pnpm release:app:fireos:all --start 5    # explicit versionCode
 *   pnpm release:app:fireos:all --dry-run    # print the plan, change nothing
 *
 * Root /*.apk is gitignored. Uploading is manual: Amazon Developer Console → Release Tracks →
 * Create a Release → Fire OS (docs/TV.md "Fire OS release").
 */
const path = require("node:path");
const { appRoot, releaseAndroidDirLocks, runReleaseAll } = require("./lib/release-all.cjs");

runReleaseAll({
  title: "Fire OS release (Amazon Appstore)",
  ext: "apk",
  order: ["fireos"],
  beforePrebuild: releaseAndroidDirLocks,
  reuseNote: "Amazon requires a higher versionCode than the last submitted version.",
  devices: {
    fireos: {
      codeKey: "EXPO_FIREOS_VERSION_CODE",
      versionKey: "EXPO_FIREOS_APP_VERSION",
      prebuild: ["prebuild:app:fireos"],
      release: ["release:app:fireos"],
      artifact: () => path.join(appRoot, "android", "amazon-upload", "app-release.apk"),
    },
  },
});
