#!/usr/bin/env node
/**
 * Check a Fire OS APK against the Amazon Appstore's submission rules before it is uploaded:
 * upload certificate, version, ABIs, optional touchscreen, target SDK, not debuggable, zipalign.
 * Usage: node scripts/verify-fireos-apk.js [path-to.apk]
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { loadAppEnv } = require("./lib/release-app-env.cjs");
const {
  resolveAndroidVersionCode,
  resolvePlatformVersion,
} = require("./lib/platform-versions.cjs");

/** Fire OS 16 (API 36) is the highest level Amazon enforces; it covers every older Fire OS. */
const REQUIRED_TARGET_SDK = 36;
const REQUIRED_ABIS = ["arm64-v8a", "armeabi-v7a"];
const PACKAGE = "app.munibtracker";

const appRoot = path.resolve(__dirname, "..");
const inputPath = process.argv[2] === "--" ? process.argv[3] : process.argv[2];
const apk = path.resolve(
  inputPath || path.join(appRoot, "android", "amazon-upload", "app-release.apk"),
);
if (!fs.existsSync(apk)) {
  console.error(`File not found: ${apk}`);
  process.exit(1);
}
loadAppEnv(appRoot);

function buildTool(name) {
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk")
      : path.join(process.env.HOME || "", "Library", "Android", "sdk"));
  const dir = path.join(sdk, "build-tools");
  const bin = process.platform === "win32" ? `${name}.exe` : name;
  const versions = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((v) => fs.existsSync(path.join(dir, v, bin)))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    : [];
  if (!versions.length) {
    console.error(`${name} not found — set ANDROID_HOME or install Android SDK build-tools.`);
    process.exit(1);
  }
  return path.join(dir, versions[0], bin);
}

const badging = spawnSync(buildTool("aapt2"), ["dump", "badging", apk], {
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
});
if (badging.status !== 0) {
  console.error(badging.stderr || "aapt2 failed");
  process.exit(1);
}
const out = badging.stdout;
const find = (re) => out.match(re)?.[1] ?? "";
const abis = [...(out.match(/^(?:alt-)?native-code:.*$/gm) ?? []).join(" ").matchAll(/'([^']+)'/g)]
  .map((m) => m[1])
  .sort();
const targetSdk = Number(find(/^targetSdkVersion:'(\d+)'/m));
const aligned = spawnSync(buildTool("zipalign"), ["-c", "-P", "16", "4", apk], {
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
});

const expectedCode = String(resolveAndroidVersionCode("fireos"));
const expectedName = resolvePlatformVersion("fireos", appRoot);
const checks = [
  ["package", find(/^package: name='([^']+)'/m), (v) => v === PACKAGE],
  ["versionCode", find(/versionCode='(\d+)'/), (v) => v === expectedCode],
  ["versionName", find(/versionName='([^']+)'/), (v) => v === expectedName],
  ["targetSdk", targetSdk, (v) => v >= REQUIRED_TARGET_SDK],
  ["ABIs", abis.join(", "), (v) => v === REQUIRED_ABIS.join(", ")],
  [
    "required features",
    [...out.matchAll(/^ {2}uses-feature: name='([^']+)'/gm)].map((m) => m[1]).join(", ") || "none",
    (v) => !/touchscreen|faketouch|leanback|camera|microphone|location|telephony/.test(v),
  ],
  ["debuggable", /^application-debuggable/m.test(out), (v) => v === false],
  ["zipaligned", aligned.status === 0, (v) => v === true],
];

console.log(`\nFire OS APK checks: ${apk}`);
let failed = false;
for (const [label, value, ok] of checks) {
  const pass = ok(value);
  if (!pass) failed = true;
  console.log(`  ${pass ? "✔" : "✖"} ${label}: ${value}`);
}
if (failed) {
  console.error(`\nFire OS APK rejected (expected ${expectedName} / ${expectedCode}).\n`);
  process.exit(1);
}

// Signing certificate + 16 KB ELF alignment (same checks as the Play bundles).
const signing = spawnSync(
  process.execPath,
  [path.join(__dirname, "verify-android-upload-aab.js"), apk],
  { stdio: "inherit" },
);
process.exit(signing.status ?? 1);
