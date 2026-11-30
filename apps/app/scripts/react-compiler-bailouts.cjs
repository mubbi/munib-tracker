#!/usr/bin/env node
/**
 * Lists the functions the React Compiler skips ("bails out of") — they run
 * without automatic memoization. Uses the installed babel-plugin-react-compiler
 * with the options babel-preset-expo passes (`target: "19"`).
 *
 *   node scripts/react-compiler-bailouts.cjs                       # whole src/
 *   node scripts/react-compiler-bailouts.cjs src/components/ui/sheet.tsx …
 *
 * Prints one line per bailing function (file:line, reason) and the totals.
 * Exit code 0 always — this is a diagnostic, the regression guard is
 * `src/__tests__/memo-deps-guard.test.ts`.
 */
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const appRoot = path.join(__dirname, "..");
const fromPreset = createRequire(require.resolve("babel-preset-expo"));
const babel = fromPreset("@babel/core");
const compiler = fromPreset.resolve("babel-plugin-react-compiler");
const syntaxTs = fromPreset.resolve("@babel/plugin-syntax-typescript");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__" && entry.name !== "test-support") walk(p, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

const args = process.argv.slice(2);
const files = args.length > 0 ? args.map((f) => path.resolve(f)) : walk(path.join(appRoot, "src"));

let compiled = 0;
let bailed = 0;
const byReason = new Map();
for (const file of files) {
  const events = [];
  babel.transformSync(fs.readFileSync(file, "utf8"), {
    filename: file,
    babelrc: false,
    configFile: false,
    plugins: [
      [
        compiler,
        { target: "19", panicThreshold: "none", logger: { logEvent: (_, e) => events.push(e) } },
      ],
      [syntaxTs, { isTSX: file.endsWith("x") }],
    ],
  });
  compiled += events.filter((e) => e.kind === "CompileSuccess").length;
  const seen = new Set();
  for (const e of events) {
    if (e.kind !== "CompileError") continue;
    const line = e.fnLoc?.start?.line;
    if (seen.has(line)) continue; // first error per function
    seen.add(line);
    bailed += 1;
    const detail = e.detail?.options ?? e.detail ?? {};
    const reason = String(detail.reason ?? "?").replace(/^\(BuildHIR::[\w.]+\) /, "");
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
    console.log(`${path.relative(appRoot, file)}:${line}  ${reason}`);
  }
}
console.log(`\n${compiled} functions compiled, ${bailed} bailed out`);
for (const [reason, count] of [...byReason].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${count}  ${reason}`);
}
