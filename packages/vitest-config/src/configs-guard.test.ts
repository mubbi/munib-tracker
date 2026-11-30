/**
 * Every Vitest config in the repo must load the no-network guard. A config that
 * rebuilds `setupFiles` (a plain object spread over a preset, a new array)
 * would drop it silently — this test resolves each config the way Vitest does
 * and checks the resulting `test.setupFiles`.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { NO_NETWORK_SETUP } from "./ci";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
/** Workspace parents; configs live at each workspace root. */
const WORKSPACE_PARENTS = ["apps", "packages", "tools"];
/** `vitest.config.ts`, `vitest.config.e2e.mts`, `vitest.e2e.config.ts`, … */
const CONFIG_FILE = /^vitest(\.[\w-]+)?\.config(\.[\w-]+)?\.[cm]?[jt]s$/;

function vitestConfigFiles(): string[] {
  const files: string[] = [];
  for (const parent of WORKSPACE_PARENTS) {
    const parentDir = path.join(REPO_ROOT, parent);
    for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(parentDir, entry.name);
      for (const file of readdirSync(dir)) {
        if (CONFIG_FILE.test(file)) files.push(path.join(dir, file));
      }
    }
  }
  return files.sort();
}

type ConfigExport =
  | { test?: { setupFiles?: string | string[] } }
  | ((env: { mode: string; command: string }) => unknown);

async function resolvedSetupFiles(file: string): Promise<string[]> {
  const mod = (await import(pathToFileURL(file).href)) as { default: ConfigExport };
  const exported = mod.default;
  const config = (
    typeof exported === "function" ? await exported({ mode: "test", command: "serve" }) : exported
  ) as { test?: { setupFiles?: string | string[] } };
  const setup = config.test?.setupFiles ?? [];
  return Array.isArray(setup) ? setup : [setup];
}

/** The specifier, or a path to this package's `src/no-network.ts`. */
function isGuard(entry: string): boolean {
  if (entry === NO_NETWORK_SETUP) return true;
  return path.resolve(entry) === path.resolve(import.meta.dirname, "no-network.ts");
}

const files = vitestConfigFiles();

describe("Vitest configs load the no-network guard", () => {
  it("finds the workspace configs", () => {
    const relative = files.map((f) => path.relative(REPO_ROOT, f).replaceAll("\\", "/"));
    // Spot-check discovery so a broken glob can't make the suite vacuous.
    expect(relative).toEqual(
      expect.arrayContaining([
        "apps/admin/vitest.config.mts",
        "apps/api/vitest.config.mts",
        "apps/api/vitest.config.e2e.mts",
        "apps/marketing-web/vitest.config.mts",
        "packages/shared/vitest.config.ts",
        "packages/vitest-config/vitest.config.ts",
      ]),
    );
  });

  it.each(files.map((f) => [path.relative(REPO_ROOT, f).replaceAll("\\", "/"), f]))(
    "%s",
    async (_label, file) => {
      const setupFiles = await resolvedSetupFiles(file);
      expect(setupFiles.some(isGuard), `setupFiles: ${JSON.stringify(setupFiles)}`).toBe(true);
    },
  );
});
