import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCANNED_DIRS = ["app", "components", "lib"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .filter((entry) => !/\.(test|spec)\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** True when the first statement (after leading comments) is the "use client" directive. */
function isUseClientModule(source: string): boolean {
  let rest = source.trimStart();
  while (rest.startsWith("//") || rest.startsWith("/*")) {
    const lineComment = rest.startsWith("//");
    const end = lineComment ? rest.indexOf("\n") : rest.indexOf("*/", 2);
    if (end === -1) return false;
    rest = rest.slice(end + (lineComment ? 1 : 2)).trimStart();
  }
  return /^["']use client["']/.test(rest);
}

describe("'use client' module boundary", () => {
  it("exports only components and hooks from client modules", () => {
    // A server component that imports a plain value (a class string, a script) from a
    // "use client" module receives a client reference function instead of the value,
    // so it silently renders nothing (e.g. the sidebar content offset went missing).
    // Shared constants belong in a module without the directive.
    const offenders = SCANNED_DIRS.flatMap((dir) => sourceFiles(path.join(ROOT, dir)))
      .map((file) => ({ file, source: readFileSync(file, "utf8") }))
      .filter(({ source }) => isUseClientModule(source))
      .flatMap(({ file, source }) =>
        [...source.matchAll(/^export (?:const|let|var|enum) (\w+)/gm)]
          .map((m) => m[1] ?? "")
          .filter((name) => !/^(?:[A-Z][a-z0-9]\w*|use[A-Z]\w*)$/.test(name))
          .map((name) => `${path.relative(ROOT, file)}#${name}`),
      );
    expect(offenders).toEqual([]);
  });
});
