/**
 * Conditional autolinking for Apple TV / Android TV (`EXPO_TV=1`).
 * Phone-only native surfaces (widgets, Wear, quick actions, STT) still live in
 * node_modules and would otherwise link into Leanback / tvOS builds; TV-only
 * modules (munib-tv-home) would otherwise link into phone builds.
 * The lists live in plugins/tvExcludedPackages.cjs (shared with withTvExpoModuleExcludes).
 */
const { autolinkingExcludes, isTvEnv } = require("./plugins/tvExcludedPackages.cjs");

const tv = isTvEnv();

/** @type {import('@react-native-community/cli-types').Config} */
module.exports = {
  dependencies: {
    ...Object.fromEntries(
      autolinkingExcludes(tv).map((name) => [name, { platforms: { android: null, ios: null } }]),
    ),
    // ORT's legacy unimodule.json makes Expo link the .so files but skip its ReactPackage.
    // Explicit Android config opts into RN discovery so NativeModules.Onnxruntime exists.
    ...(!tv && { "onnxruntime-react-native": { platforms: { android: {} } } }),
  },
};
