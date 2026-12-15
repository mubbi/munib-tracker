/**
 * iOS (phone prebuild): install `onnxruntime-c` from the local pod in
 * `apps/app/vendor/onnxruntime-c` when it exists.
 *
 * The trunk podspec downloads its archive from download.onnxruntime.ai, which
 * currently fails TLS (`*.azureedge.net` certificate) and 404s —
 * https://github.com/microsoft/onnxruntime/issues/34408. `scripts/prebuild-ios.js`
 * runs `scripts/setup-onnxruntime-local-pod.cjs` before `pod install`, which builds
 * the local pod from the Microsoft-signed `Microsoft.ML.OnnxRuntime` NuGet package
 * (same static xcframework). Without that folder the Podfile falls back to trunk.
 *
 * `scripts/isolate-onnxruntime-symbol.cjs` patches the vendored xcframework too,
 * since a `:path` pod is not copied into `Pods/`.
 *
 * TV prebuilds exclude onnxruntime-react-native and don't load this plugin.
 * Remove once #34408 is fixed (plus the prebuild step and the setup script).
 */
const { createRunOncePlugin, withDangerousMod } = require("@expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const MARKER = "# Munib: local onnxruntime-c pod (microsoft/onnxruntime#34408)";

const PODFILE_LINES = `
  ${MARKER}
  ort_local_pod = File.join(__dir__, '..', 'vendor', 'onnxruntime-c')
  if File.exist?(File.join(ort_local_pod, 'onnxruntime-c.podspec.json'))
    pod 'onnxruntime-c', :path => ort_local_pod
  end
`;

/**
 * Insert the local pod right after `use_expo_modules!` in the app target. Idempotent.
 * @param {string} contents Podfile text
 * @returns {string}
 */
function applyOnnxruntimeLocalPod(contents) {
  if (contents.includes(MARKER)) return contents;
  const pattern = /^ {2}use_expo_modules!.*\n/m;
  if (!pattern.test(contents)) {
    throw new Error("withOnnxruntimeLocalPod: Podfile missing use_expo_modules!");
  }
  return contents.replace(pattern, (match) => `${match}${PODFILE_LINES}`);
}

function withOnnxruntimeLocalPod(config) {
  return withDangerousMod(config, [
    "ios",
    async (cfg) => {
      const podfilePath = path.join(cfg.modRequest.platformProjectRoot, "Podfile");
      const contents = await fs.promises.readFile(podfilePath, "utf8");
      const next = applyOnnxruntimeLocalPod(contents);
      if (next !== contents) await fs.promises.writeFile(podfilePath, next);
      return cfg;
    },
  ]);
}

module.exports = createRunOncePlugin(
  withOnnxruntimeLocalPod,
  "with-onnxruntime-local-pod",
  "1.0.0",
);
module.exports.applyOnnxruntimeLocalPod = applyOnnxruntimeLocalPod;
module.exports.MARKER = MARKER;
