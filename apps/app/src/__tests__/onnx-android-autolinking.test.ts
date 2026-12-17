import { execFileSync } from "node:child_process";
import { join } from "node:path";

// A bundled libonnxruntimejsi.so alone doesn't expose NativeModules.Onnxruntime.
// Check the React Native package data that Gradle uses to generate PackageList.java.
function resolveAndroidBinding(tv: boolean) {
  const output = execFileSync(
    process.execPath,
    [
      require.resolve("expo/bin/autolinking"),
      "react-native-config",
      "--platform",
      "android",
      "--json",
    ],
    {
      cwd: join(__dirname, "../.."),
      env: { ...process.env, EXPO_TV: tv ? "1" : "0" },
      encoding: "utf8",
    },
  );
  return JSON.parse(output).dependencies["onnxruntime-react-native"]?.platforms.android;
}

it("registers the ONNX ReactPackage for Quran Practice on Android phones", () => {
  expect(resolveAndroidBinding(false)).toMatchObject({
    packageImportPath: "import ai.onnxruntime.reactnative.OnnxruntimePackage;",
    packageInstance: "new OnnxruntimePackage()",
  });
});

it("keeps the phone-only ONNX binding out of Android TV", () => {
  expect(resolveAndroidBinding(true)).toBeUndefined();
});
