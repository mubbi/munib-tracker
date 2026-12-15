const { applyOnnxruntimeLocalPod, MARKER } = require("./withOnnxruntimeLocalPod.cjs");

const PODFILE = `prepare_react_native_project!

target 'MunibTracker' do
  use_expo_modules!(exclude: ['munib-tv-home'])

  config = use_native_modules!(config_command)
end
`;

describe("withOnnxruntimeLocalPod", () => {
  it("adds the vendored onnxruntime-c pod inside the app target, after use_expo_modules!", () => {
    const out = applyOnnxruntimeLocalPod(PODFILE);
    const marker = out.indexOf(MARKER);
    expect(marker).toBeGreaterThan(out.indexOf("use_expo_modules!"));
    expect(marker).toBeLessThan(out.indexOf("use_native_modules!"));
    expect(out).toContain("pod 'onnxruntime-c', :path => ort_local_pod");
    expect(out).toContain("File.join(__dir__, '..', 'vendor', 'onnxruntime-c')");
  });

  it("only uses the local pod when its podspec exists", () => {
    const out = applyOnnxruntimeLocalPod(PODFILE);
    expect(out).toContain("if File.exist?(File.join(ort_local_pod, 'onnxruntime-c.podspec.json'))");
  });

  it("is idempotent", () => {
    const once = applyOnnxruntimeLocalPod(PODFILE);
    expect(applyOnnxruntimeLocalPod(once)).toBe(once);
  });

  it("fails loudly when the Podfile has no use_expo_modules!", () => {
    expect(() => applyOnnxruntimeLocalPod("platform :ios\n")).toThrow(/use_expo_modules!/);
  });
});
