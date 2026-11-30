import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * `scripts/ensure-build-env.js` gates every local native release. It resolves
 * `.env`, `app.json` and `ios-keys/` from its own location, so each case runs a
 * copy in a throwaway app root: the developer's real `.env` / keys never leak in.
 */
const APP_DIR = join(__dirname, "..", "..");

let root = "";

function removeRoot() {
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
}

function setupRoot({ dotEnv, keys = [] }: { dotEnv?: string; keys?: string[] } = {}) {
  removeRoot();
  root = mkdtempSync(join(tmpdir(), "ensure-build-env-"));
  mkdirSync(join(root, "scripts"));
  cpSync(
    join(APP_DIR, "scripts", "ensure-build-env.js"),
    join(root, "scripts", "ensure-build-env.js"),
  );
  cpSync(join(APP_DIR, "scripts", "lib"), join(root, "scripts", "lib"), { recursive: true });
  writeFileSync(join(root, "app.json"), JSON.stringify({ expo: { version: "2.3.4" } }));
  if (dotEnv !== undefined) writeFileSync(join(root, ".env"), dotEnv);
  if (keys.length > 0) {
    mkdirSync(join(root, "ios-keys"));
    for (const name of keys) {
      writeFileSync(
        join(root, "ios-keys", name),
        "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
      );
    }
  }
}

const VALID_ENV = {
  EXPO_IOS_APP_BUILD_NUMBER: "12",
  EXPO_ANDROID_VERSION_CODE: "34",
  EXPO_PUBLIC_API_URL: "https://api.example.test/api/v1",
};

function run(env: Record<string, string | undefined>, args: string[] = []) {
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts", "ensure-build-env.js"), ...args],
    {
      // Only what Node needs to start: no inherited EXPO_* / signing variables.
      env: Object.fromEntries(
        Object.entries({
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          ...env,
        }).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ),
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

beforeEach(() => setupRoot());

afterEach(removeRoot);

describe("ensure-build-env: EXPO_PUBLIC_API_URL", () => {
  it.each<[string, string | undefined]>([
    ["unset", undefined],
    ["empty", ""],
    ["whitespace only", "   "],
  ])("exits 1 with a clear message when it is %s", (_label, apiUrl) => {
    const { status, stderr, stdout } = run({ ...VALID_ENV, EXPO_PUBLIC_API_URL: apiUrl });

    expect(status).toBe(1);
    expect(stderr).toContain("Missing EXPO_PUBLIC_API_URL");
    expect(stderr).toContain("apps/app/.env");
    // Stops before the version summary.
    expect(stdout).not.toContain("--- Release versions ---");
  });

  it("passes and prints the release summary when it is set", () => {
    const { status, stderr, stdout } = run(VALID_ENV);

    expect(status).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("--- Release versions ---");
    expect(stdout).toContain("EXPO_IOS_APP_BUILD_NUMBER     → 12");
    expect(stdout).toContain("EXPO_ANDROID_VERSION_CODE     → 34");
    expect(stdout).toContain("--- ios-keys ---");
  });

  it("reads it from the app's .env file", () => {
    setupRoot({ dotEnv: "EXPO_PUBLIC_API_URL=https://api.example.test/api/v1\n" });

    const { status } = run({ ...VALID_ENV, EXPO_PUBLIC_API_URL: undefined });

    expect(status).toBe(0);
  });

  it("lets an empty shell value win over the .env file, and fails", () => {
    setupRoot({ dotEnv: "EXPO_PUBLIC_API_URL=https://api.example.test/api/v1\n" });

    const { status, stderr } = run({ ...VALID_ENV, EXPO_PUBLIC_API_URL: "" });

    expect(status).toBe(1);
    expect(stderr).toContain("Missing EXPO_PUBLIC_API_URL");
  });
});

describe("ensure-build-env: version checks (unchanged)", () => {
  it("reports missing version variables before the API URL", () => {
    const { status, stderr } = run({});

    expect(status).toBe(1);
    expect(stderr).toContain(
      "Missing required version environment variables: EXPO_IOS_APP_BUILD_NUMBER, EXPO_ANDROID_VERSION_CODE",
    );
    expect(stderr).not.toContain("EXPO_PUBLIC_API_URL");
  });

  it.each<[string, Record<string, string>, string]>([
    [
      "a zero Android version code",
      { EXPO_ANDROID_VERSION_CODE: "0" },
      "EXPO_ANDROID_VERSION_CODE must be a positive integer.",
    ],
    [
      "a non-numeric Android version code",
      { EXPO_ANDROID_VERSION_CODE: "abc" },
      "EXPO_ANDROID_VERSION_CODE must be a positive integer.",
    ],
    [
      "a dotted iOS build number",
      { EXPO_IOS_APP_BUILD_NUMBER: "1.2" },
      "EXPO_IOS_APP_BUILD_NUMBER must be a positive integer string.",
    ],
  ])("rejects %s", (_label, override, message) => {
    const { status, stderr } = run({ ...VALID_ENV, ...override });

    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });

  it("requires the Apple TV build number for --tv, not the iPhone one", () => {
    const tvEnv = { ...VALID_ENV, EXPO_IOS_APP_BUILD_NUMBER: undefined };

    const missing = run(tvEnv, ["--tv"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(
      "Missing required version environment variables: EXPO_TVOS_APP_BUILD_NUMBER",
    );

    expect(run({ ...tvEnv, EXPO_TVOS_APP_BUILD_NUMBER: "7" }, ["--tv"]).status).toBe(0);
  });
});

describe("ensure-build-env: --ios-eas keys", () => {
  const KEYS = [
    "munib_build_api_AuthKey_ABCDEFGHIJ.p8",
    "munib_signin_AuthKey_KLMNOPQRST.p8",
    "munib_apn_AuthKey_UVWXYZ0123.p8",
  ];

  it("exits 1 when the App Store Connect key is missing", () => {
    const { status, stderr } = run(VALID_ENV, ["--ios-eas"]);

    expect(status).toBe(1);
    expect(stderr).toContain("Missing ios-keys/munib_build_api_AuthKey_<KEY_ID>.p8");
  });

  it("exits 1 when the keys exist but the issuer id does not", () => {
    setupRoot({ keys: KEYS });

    const { status, stderr } = run(VALID_ENV, ["--ios-eas"]);

    expect(status).toBe(1);
    expect(stderr).toContain("Missing App Store Connect Issuer ID for EAS builds.");
  });

  it("passes with every key and the issuer id", () => {
    setupRoot({ keys: KEYS });

    const { status, stdout } = run({ ...VALID_ENV, APP_STORE_CONNECT_API_ISSUER_ID: "issuer-1" }, [
      "--ios-eas",
    ]);

    expect(status).toBe(0);
    expect(stdout).toContain("munib_build_api_AuthKey_ABCDEFGHIJ.p8 (Key ID ABCDEFGHIJ)");
    expect(stdout).toContain("ASC Issuer ID: set");
  });

  it("exits 1 with the resolver's message when two keys match one role", () => {
    setupRoot({ keys: [...KEYS, "munib_build_api_AuthKey_ZZZZZZZZZZ.p8"] });

    const { status, stderr } = run(VALID_ENV, ["--ios-eas"]);

    expect(status).toBe(1);
    expect(stderr).toContain("Multiple keys match munib_build_api_AuthKey_*");
  });
});
