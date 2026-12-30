import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** Fire OS (Amazon Appstore) has its own versions; Play builds must never read them. */
const LIB = join(__dirname, "..", "..", "scripts", "lib", "platform-versions.cjs");

function prepare(platform: string, env: Record<string, string>) {
  const code = `
    const v = require(${JSON.stringify(LIB)});
    const resolved = v.resolveVersionPlatform("android", { tv: true });
    const r = v.preparePlatformRelease(${JSON.stringify(platform)}, undefined, { requireVersionCodes: true });
    console.log(JSON.stringify({ resolved, version: r.marketingVersion, code: r.versionCode }));`;
  const result = spawnSync(process.execPath, ["-e", code], {
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      EXPO_ANDROID_TV_APP_VERSION: "3.0.0",
      EXPO_ANDROID_VERSION_CODE: "90",
      EXPO_FIREOS_APP_VERSION: "2.0.0",
      ...env,
    },
    encoding: "utf8",
    timeout: 30_000,
  });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

describe("Fire OS version env", () => {
  it("uses the EXPO_FIREOS_* keys when EXPO_FIREOS=1", () => {
    const r = prepare("fireos", { EXPO_FIREOS: "1", EXPO_FIREOS_VERSION_CODE: "4" });
    expect(JSON.parse(r.stdout)).toEqual({ resolved: "fireos", version: "2.0.0", code: 4 });
  });

  it("keeps the Play Android TV build on the shared Play counter", () => {
    const r = prepare("android-tv", { EXPO_FIREOS_VERSION_CODE: "4" });
    expect(JSON.parse(r.stdout)).toEqual({ resolved: "android-tv", version: "3.0.0", code: 90 });
  });

  it("fails a release without EXPO_FIREOS_VERSION_CODE instead of using the Play code", () => {
    const r = prepare("fireos", { EXPO_FIREOS: "1" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Missing EXPO_FIREOS_VERSION_CODE");
  });
});
