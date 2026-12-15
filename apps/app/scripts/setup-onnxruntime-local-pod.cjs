#!/usr/bin/env node
/**
 * Build a local `onnxruntime-c` CocoaPod from Microsoft's NuGet package.
 *
 * Why: the trunk podspec downloads `pod-archive-onnxruntime-c-<ver>.zip` from
 * download.onnxruntime.ai, which serves a `*.azureedge.net` certificate (curl 60)
 * and 404s — see https://github.com/microsoft/onnxruntime/issues/34408. The same
 * static `onnxruntime.xcframework` ships in the official, Microsoft-signed
 * `Microsoft.ML.OnnxRuntime` NuGet package, so we vendor it as a `:path` pod.
 *
 * Output (git-ignored): apps/app/vendor/onnxruntime-c/
 *   onnxruntime.xcframework/  LICENSE  Headers/*.h  onnxruntime-c.podspec.json
 * plugins/withOnnxruntimeLocalPod.cjs points the Podfile at it when it exists.
 *
 * The version always matches onnxruntime-react-native (its podspec pins
 * onnxruntime-c to the same version). The .nupkg is checked against the SHA-512
 * nuget.org publishes before anything is extracted. Idempotent: a matching
 * vendored pod is left alone.
 *
 * Remove once #34408 is fixed: delete vendor/onnxruntime-c and this step.
 *
 *   node scripts/setup-onnxruntime-local-pod.cjs [--force]
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const APP_ROOT = path.join(__dirname, "..");
const POD_NAME = "onnxruntime-c";
const NUGET_ID = "microsoft.ml.onnxruntime";
const POD_DIR = path.join(APP_ROOT, "vendor", POD_NAME);
const CACHE_DIR = path.join(APP_ROOT, "vendor", ".cache");
const STAMP = path.join(POD_DIR, ".version");
const XCFRAMEWORK_ZIP = "runtimes/ios/native/onnxruntime.xcframework.zip";

function ortVersion() {
  const pkg = require.resolve("onnxruntime-react-native/package.json", { paths: [APP_ROOT] });
  return JSON.parse(fs.readFileSync(pkg, "utf8")).version;
}

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`);
  return res;
}

/** nuget.org's published SHA-512 (base64) for the package version. */
async function publishedSha512(version) {
  const reg = await (
    await fetchOk(`https://api.nuget.org/v3/registration5-gz-semver2/${NUGET_ID}/${version}.json`)
  ).json();
  const entry = await (await fetchOk(reg.catalogEntry)).json();
  if (entry.packageHashAlgorithm !== "SHA512" || !entry.packageHash) {
    throw new Error(`nuget catalog entry for ${version} has no SHA512 packageHash`);
  }
  return entry.packageHash;
}

async function downloadNupkg(version) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `${NUGET_ID}.${version}.nupkg`);
  const expected = await publishedSha512(version);
  const sha512 = (buf) => crypto.createHash("sha512").update(buf).digest("base64");

  if (fs.existsSync(file) && sha512(fs.readFileSync(file)) === expected) return file;

  const url = `https://api.nuget.org/v3-flatcontainer/${NUGET_ID}/${version}/${NUGET_ID}.${version}.nupkg`;
  console.log(`onnxruntime-local-pod: downloading ${url}`);
  const buf = Buffer.from(await (await fetchOk(url)).arrayBuffer());
  const actual = sha512(buf);
  if (actual !== expected) {
    throw new Error(`nupkg SHA-512 mismatch: expected ${expected}, got ${actual}`);
  }
  fs.writeFileSync(file, buf);
  return file;
}

/** Trunk podspec for this version with only `source` replaced (the files are local). */
async function localPodspec(version) {
  const md5 = crypto.createHash("md5").update(POD_NAME).digest("hex");
  const url = `https://cdn.cocoapods.org/Specs/${md5[0]}/${md5[1]}/${md5[2]}/${POD_NAME}/${version}/${POD_NAME}.podspec.json`;
  const spec = await (await fetchOk(url)).json();
  if (spec.version !== version) throw new Error(`trunk podspec version ${spec.version}`);
  spec.source = { http: "file:///dev/null" };
  return `${JSON.stringify(spec, null, 2)}\n`;
}

async function main() {
  if (process.platform !== "darwin") {
    console.log("onnxruntime-local-pod: not macOS — skip");
    return;
  }
  const version = ortVersion();
  const force = process.argv.includes("--force");
  if (
    !force &&
    fs.existsSync(STAMP) &&
    fs.readFileSync(STAMP, "utf8").trim() === version &&
    fs.existsSync(path.join(POD_DIR, "onnxruntime.xcframework"))
  ) {
    console.log(`onnxruntime-local-pod: ${POD_NAME} ${version} already vendored`);
    return;
  }

  const nupkg = await downloadNupkg(version);
  const podspec = await localPodspec(version);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "munib-ort-pod-"));
  try {
    execFileSync("unzip", ["-q", "-o", nupkg, XCFRAMEWORK_ZIP, "LICENSE", "-d", tmp]);
    execFileSync("unzip", ["-q", "-o", path.join(tmp, XCFRAMEWORK_ZIP), "-d", tmp]);

    const xcframework = path.join(tmp, "onnxruntime.xcframework");
    const headers = path.join(xcframework, "ios-arm64", "onnxruntime.framework", "Headers");
    if (!fs.existsSync(headers)) throw new Error("nupkg xcframework has no ios-arm64 headers");

    fs.rmSync(POD_DIR, { recursive: true, force: true });
    fs.mkdirSync(path.join(POD_DIR, "Headers"), { recursive: true });
    fs.cpSync(xcframework, path.join(POD_DIR, "onnxruntime.xcframework"), {
      recursive: true,
      verbatimSymlinks: true,
    });
    fs.copyFileSync(path.join(tmp, "LICENSE"), path.join(POD_DIR, "LICENSE"));
    for (const h of fs.readdirSync(headers).filter((f) => f.endsWith(".h"))) {
      fs.copyFileSync(path.join(headers, h), path.join(POD_DIR, "Headers", h));
    }
    fs.writeFileSync(path.join(POD_DIR, `${POD_NAME}.podspec.json`), podspec);
    fs.writeFileSync(STAMP, `${version}\n`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`onnxruntime-local-pod: vendored ${POD_NAME} ${version} → ${POD_DIR}`);
}

main().catch((err) => {
  console.error(`onnxruntime-local-pod: ${err.message}`);
  process.exit(1);
});
