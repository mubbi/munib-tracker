import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/**
 * Guard (D92): `@tilawa/core` 2.x sends usage telemetry to tilawa.dev by default
 * (since 2.3.0) and its `createTilawa` downloads models itself. The app must never
 * do either: the listener runs through the runtime-neutral `createEngine` on files
 * the app's model store downloaded and checksum-verified (D91).
 *
 * 1. No app source or script imports a platform entry (`/web`, `/node`,
 *    `/react-native`, `/embedded`) — the only ones that build telemetry — or calls
 *    `createTilawa`, Tilawa's own downloaders, or the v5 word verifier.
 * 2. The root entry the app imports cannot reach Tilawa's telemetry or
 *    `createTilawa` modules at all (walked through the installed package's imports),
 *    so an upstream change that wires them in fails here before it ships.
 */

const APP_ROOT = join(__dirname, "..", "..", "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(c|m)?[jt]sx?$/.test(name)) out.push(path);
  }
  return out;
}

function packageDir(name: string): string {
  let dir = APP_ROOT;
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "node_modules", name, "package.json");
    if (existsSync(candidate)) return dirname(candidate);
    dir = dirname(dir);
  }
  throw new Error(`${name} is not installed`);
}

const PLATFORM_ENTRY = /["']@tilawa\/core\/(web|node|react-native|embedded)["']/;
const FORBIDDEN_CALLS = /\b(createTilawa|fetchModel|fetchWordVerifier|createWordVerifier)\s*\(/;

describe("@tilawa/core telemetry and download guard", () => {
  const sources = [...walk(join(APP_ROOT, "src")), ...walk(join(APP_ROOT, "scripts"))].filter(
    (path) => !/\.test\.[jt]sx?$/.test(path) && !path.includes(`${join("src", "test-support")}`),
  );

  it("scans the app's sources", () => {
    expect(sources.some((p) => p.endsWith(join("engine", "tilawa-v3.ts")))).toBe(true);
  });

  it("never imports a platform entry or calls createTilawa / Tilawa's downloaders", () => {
    const offenders = sources
      .filter((path) => {
        const text = readFileSync(path, "utf8");
        return PLATFORM_ENTRY.test(text) || FORBIDDEN_CALLS.test(text);
      })
      .map((path) => relative(APP_ROOT, path));
    expect(offenders).toEqual([]);
  });

  it("the root entry cannot reach Tilawa's telemetry or createTilawa modules", () => {
    const dist = join(packageDir("@tilawa/core"), "dist");
    const seen = new Set<string>();
    const queue = [join(dist, "index.js")];
    const IMPORT = /(?:from\s*|import\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g;
    while (queue.length) {
      const file = queue.pop() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) {
        const target = resolve(dirname(file), match[1] as string);
        if (target.endsWith(".js") && existsSync(target)) queue.push(target);
      }
    }
    const reached = [...seen].map((f) => relative(dist, f));
    expect(reached.length).toBeGreaterThan(5);
    expect(reached).toContain("session.js");
    expect(reached.filter((f) => /^(telemetry|tilawa|web|node|react-native)\.js$/.test(f))).toEqual(
      [],
    );
  });
});
