import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";

/**
 * React Compiler memo-dependency guard — source scan of `apps/app/src`.
 *
 * The React Compiler (Metro builds only — Jest never runs it) infers memo
 * dependencies from the values a `useMemo` / `useCallback` callback references.
 * A dep listed purely as an invalidation key (`[i18n.language]`, a content
 * `version`, `hijriAdjustment`) is silently dropped, so the memo never
 * recomputes (MOB-Q-4). Fix: route the read through a keyed reader —
 * `useContentRead()` / `useHijriRead()` / `useKeyedRead()` (see
 * `hooks/use-keyed-read.ts`) — so the key is a real input.
 *
 * Flags, per inline `useMemo` / `useCallback` with an array-literal dep list:
 * 1. a dep the callback never references (neither the path nor a prefix/extension of it);
 * 2. a dep rooted in a module-scope binding (import / top-level) — the compiler
 *    treats those as constants and drops them too.
 * Also flags a bare `getContentOverlaysReadyVersion()` outside its registry and
 * hook: a render read that neither subscribes nor survives the compiler (MOB-Q-31).
 *
 * Render-scope module-state reads: the compiler also caches a call whose inputs
 * it considers constant (no arguments) for the component's lifetime, so
 * `const today = getLocalDateString()` freezes at mount and a zero-argument
 * Learn accessor never re-localizes. Flags, in a component / hook body or an
 * inline `useMemo` callback (not in handlers, effects, nested closures or
 * `useState` / `useRef` / `useReducer` initializers):
 * 3. `new Date()` / `Date.now()` and the time / module-state getters in
 *    `RENDER_READ_DENYLIST` called with no arguments → `useToday()` / `useNow()`
 *    / `useHijriRead()`;
 * 4. zero-argument calls of localized content accessors — exported `lib/`
 *    functions that (transitively, within their module) use the overlay /
 *    localize helpers or `i18n` → `useContentRead()`.
 *
 * Compiler-bailout patterns (5): inside a component / hook function (skipping
 * `"use no memo"` ones), constructs the compiler can't compile, which make it
 * skip the WHOLE function: `try … finally`, `try` without `catch`, a
 * conditional / `?.` / `??` / `&&` inside a `try` block (→ `attempt()` from
 * `lib/attempt.ts`); a dynamic `import()` (→ a module-level loader); a
 * `ref.current =` write during render (→ `useLayoutEffect` sync /
 * `useStableEvent`). (Reanimated `sv.value =` writes are not flagged: the
 * compiler accepts many of them, so prefer `sv.set()` but check with a scan.)
 *
 * Not caught: getters called with only constant arguments, member calls
 * (`guide.getTopics()`), custom hooks taking dep arrays, deps that are
 * referenced but read through a value the compiler considers constant.
 */

// `@babel/core` comes with babel-preset-expo (resolved through it: no new dependency).
const babel = createRequire(require.resolve("babel-preset-expo"))(
  "@babel/core",
) as typeof import("@babel/core");

type NodePath = import("@babel/core").NodePath;
type Node = import("@babel/core").types.Node;

const SRC = join(__dirname, "..");
const SKIP = [/\.test\.tsx?$/, /\.d\.ts$/, /(^|\/)__tests__\//, /^test-support\//];

/**
 * `file#finding` entries that may stay, each with a reason (`"path#key": "why"`).
 * Keep it short: a stale entry fails the test, so fixed sites must be removed.
 */
const ALLOW: Record<string, string> = {
  // Deliberate: the queue scrubber reads/writes refs during render (see the comment above
  // AudioPlayerProviderLive) and useLatestRef syncs during render by contract.
  "providers/audio-player-provider.tsx#bailout:ref write during render":
    "deliberate render-phase scrubber refs",
  "providers/audio-player-provider.tsx#bailout:conditional inside try":
    "provider stays uncompiled (scrubber refs)",
  "providers/audio-player/use-latest-ref.ts#bailout:ref write during render":
    "render-phase sync is its contract",
};

/**
 * Zero-argument calls that read the clock or other module state React can't
 * see. Name → the reactive replacement (shown in the failure message).
 */
const RENDER_READ_DENYLIST: Record<string, string> = {
  getLocalDateString: "useToday()",
  msUntilNextLocalMidnight: "useToday()",
  isFriday: "isFridayDateString(useToday())",
  isWhiteDay: "isWhiteDayDateString(useToday())",
  whiteDaysHijriMonthKey: "whiteDaysHijriMonthKeyForDateString(useToday())",
  getQuranGuideDailyLessonForDate: "useContentRead(…, useToday())",
  getQuranGuideApplyChallengeForDate: "useContentRead(…, useToday())",
  getHijriObserver: "hijriObserverFor(useLocation())",
  getHijriAdjustment: "useHijriAdjustment()",
  isHapticsEnabled: "the haptics setting (useSetting)",
};

/** Helpers whose use marks a `lib/` function as a localized content accessor. */
const LOCALIZERS =
  /\b(localizeList|localizeObject|localizeContent|localizeContentList|overlayList|overlayObject|i18n)\b/;

const OVERLAY_VERSION_OWNERS = new Set([
  "lib/content-overlay-registry.ts",
  "hooks/use-content-overlay-epoch.ts",
]);

const COMPONENT_OR_HOOK = /^(use[A-Z0-9]|[A-Z])/;
const INITIALIZERS = new Set(["useState", "useRef", "useReducer"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) {
      const rel = relative(SRC, p).split(sep).join("/");
      if (!SKIP.some((r) => r.test(rel))) out.push(rel);
    }
  }
  return out;
}

function parseSource(code: string, rel: string) {
  return babel.parseSync(code, {
    filename: rel,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript", ...(rel.endsWith("x") ? (["jsx"] as const) : [])] },
  });
}

type Ast = NonNullable<ReturnType<typeof parseSource>>;

/** `lib/a/b.ts` / `lib/a/b/index.ts` → `@/lib/a/b`. */
function moduleId(rel: string): string {
  return `@/${rel.replace(/\.tsx?$/, "").replace(/\/index$/, "")}`;
}

/** `a.b.c` → ["a","b","c"]; null for computed / call / other expressions. */
function memberPath(node: Node | null | undefined): string[] | null {
  const parts: string[] = [];
  let n = node;
  while (n && (n.type === "MemberExpression" || n.type === "OptionalMemberExpression")) {
    if (n.computed || n.property.type !== "Identifier") return null;
    parts.unshift(n.property.name);
    n = n.object;
  }
  if (n?.type !== "Identifier") return null;
  parts.unshift(n.name);
  return parts;
}

/** One path is a prefix of the other (`a.b` covers `a.b.c` and vice versa). */
function overlaps(a: string[], b: string[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

function isDeclaredWithin(path: NodePath, name: string, scopeOwner: NodePath): boolean {
  let scope = path.scope.getBinding(name)?.scope;
  while (scope) {
    if (scope === scopeOwner.scope) return true;
    scope = scope.parent;
  }
  return false;
}

/** Free references (outside-scope member paths) inside a memo callback. */
function freeReferences(fn: NodePath): string[][] {
  const refs: string[][] = [];
  fn.traverse({
    ReferencedIdentifier(ip: NodePath) {
      const node = ip.node;
      if (node.type === "JSXIdentifier") {
        if (!isDeclaredWithin(ip, node.name, fn)) refs.push([node.name]);
        return;
      }
      if (node.type !== "Identifier" || isDeclaredWithin(ip, node.name, fn)) return;
      let top: NodePath = ip;
      while (
        top.parentPath &&
        (top.parentPath.isMemberExpression() || top.parentPath.isOptionalMemberExpression()) &&
        (top.parentPath.node as { object: Node }).object === top.node &&
        !(top.parentPath.node as { computed: boolean }).computed
      ) {
        top = top.parentPath;
      }
      refs.push(memberPath(top.node) ?? [node.name]);
    },
  });
  return refs;
}

/**
 * Localized content accessors: module id → exported top-level functions callable
 * with no arguments whose body uses a localizer, directly or via a same-module function.
 */
function localizedAccessors(files: string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const rel of files) {
    if (!rel.startsWith("lib/")) continue;
    const code = readFileSync(join(SRC, rel), "utf8");
    if (!LOCALIZERS.test(code)) continue;
    const ast = parseSource(code, rel);
    if (!ast) continue;
    const fns = new Map<string, { text: string; zeroArg: boolean; exported: boolean }>();
    babel.traverse(ast, {
      Function(fp) {
        if (fp.getFunctionParent()) return; // top-level functions only
        const parent = fp.parentPath;
        let name: string | undefined;
        let decl: NodePath | null = null;
        if (fp.isFunctionDeclaration()) {
          name = fp.node.id?.name;
          decl = fp;
        } else if (parent?.isVariableDeclarator() && parent.node.id.type === "Identifier") {
          name = parent.node.id.name;
          decl = parent.parentPath;
        }
        if (!name || !decl) return;
        const zeroArg = fp.node.params.every(
          (param) =>
            param.type === "AssignmentPattern" ||
            (param.type === "Identifier" && param.optional === true),
        );
        fns.set(name, {
          text: code.slice(fp.node.start ?? 0, fp.node.end ?? 0),
          zeroArg,
          exported: decl.parentPath?.isExportNamedDeclaration() ?? false,
        });
      },
    });
    const localized = new Set<string>();
    for (let grew = true; grew; ) {
      grew = false;
      for (const [name, info] of fns) {
        if (localized.has(name)) continue;
        const usesLocalized = [...localized].some((other) =>
          new RegExp(`\\b${other}\\b`).test(info.text),
        );
        if (LOCALIZERS.test(info.text) || usesLocalized) {
          localized.add(name);
          grew = true;
        }
      }
    }
    const names = new Set(
      [...localized].filter(
        (name) =>
          !COMPONENT_OR_HOOK.test(name) && fns.get(name)?.exported && fns.get(name)?.zeroArg,
      ),
    );
    if (names.size > 0) out.set(moduleId(rel), names);
  }
  return out;
}

function functionName(fn: NodePath): string | undefined {
  const node = fn.node as { id?: { name: string } | null };
  if (node.id?.name) return node.id.name;
  let parent = fn.parentPath;
  // `memo(…)` / `forwardRef(…)` wrappers (not `lazy(() => import(…))` loaders)
  if (parent?.isCallExpression()) {
    const wrapper = calleeName(parent.node);
    if (wrapper !== "memo" && wrapper !== "forwardRef") return undefined;
    parent = parent.parentPath;
  }
  if (parent?.isVariableDeclarator() && parent.node.id.type === "Identifier") {
    return parent.node.id.name;
  }
  return undefined;
}

function calleeName(node: Node): string | undefined {
  if (node.type !== "CallExpression") return undefined;
  const callee = node.callee;
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  return undefined;
}

/**
 * True when `p` runs on every render of a component / hook: its body or an inline
 * `useMemo` callback — not a handler, effect, nested closure or state initializer.
 */
function isRenderScope(p: NodePath): boolean {
  const fn = p.getFunctionParent();
  if (!fn) return false;
  let owner: NodePath | null = fn;
  const name = functionName(fn);
  if (!name || !COMPONENT_OR_HOOK.test(name)) {
    const call = fn.parentPath;
    if (!call?.isCallExpression() || fn.key !== 0 || calleeName(call.node) !== "useMemo") {
      return false;
    }
    owner = call.getFunctionParent();
    const ownerName = owner ? functionName(owner) : undefined;
    if (!ownerName || !COMPONENT_OR_HOOK.test(ownerName)) return false;
  }
  for (let q: NodePath | null = p.parentPath; q && q !== owner; q = q.parentPath) {
    const callName = q.isCallExpression() ? calleeName(q.node) : undefined;
    if (callName && INITIALIZERS.has(callName)) return false;
  }
  return true;
}

function scanRenderReads(
  ast: Ast,
  rel: string,
  accessors: Map<string, Set<string>>,
  findings: Map<string, string>,
): void {
  const flag = (p: NodePath, label: string, fix: string) => {
    findings.set(
      `${rel}#${label}`,
      `${label} in render (line ${p.node.loc?.start.line}) is cached for the component's lifetime — use ${fix}`,
    );
  };
  babel.traverse(ast, {
    NewExpression(p) {
      const callee = p.node.callee;
      if (callee.type !== "Identifier" || callee.name !== "Date") return;
      if (p.node.arguments.length === 0 && isRenderScope(p)) {
        flag(p, "new Date()", "useNow() / useToday()");
      }
    },
    CallExpression(p) {
      if (p.node.arguments.length !== 0) return;
      const callee = p.node.callee;
      if (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "Date" &&
        callee.property.type === "Identifier" &&
        callee.property.name === "now"
      ) {
        if (isRenderScope(p)) flag(p, "Date.now()", "useNow()");
        return;
      }
      if (callee.type !== "Identifier") return;
      const binding = p.scope.getBinding(callee.name);
      if (binding?.kind !== "module") return;
      const spec = binding.path.node;
      const decl = binding.path.parentPath?.node;
      const source = decl?.type === "ImportDeclaration" ? decl.source.value : undefined;
      const imported =
        spec.type === "ImportSpecifier" && spec.imported.type === "Identifier"
          ? spec.imported.name
          : callee.name;
      const denied = source ? RENDER_READ_DENYLIST[imported] : undefined;
      const localized = source ? accessors.get(source)?.has(imported) : false;
      if ((!denied && !localized) || !isRenderScope(p)) return;
      flag(p, `${imported}()`, denied ?? "useContentRead(): useMemo(() => read(getX), [read])");
    },
  });
}

/** The outermost function containing `p` (a component / hook body or a helper). */
function outermostFunction(p: NodePath): NodePath | null {
  let fn = p.getFunctionParent();
  for (let up = fn?.getFunctionParent(); up; up = up.getFunctionParent()) fn = up;
  return fn;
}

function hasNoMemoDirective(fn: NodePath): boolean {
  const body = (fn.node as { body?: Node }).body;
  return (
    body?.type === "BlockStatement" &&
    body.directives.some(
      (d) => d.value.value === "use no memo" || d.value.value === "use no forget",
    )
  );
}

/** `p` sits in a component / hook (or a callback inside one) the compiler compiles. */
function inCompiledFunction(p: NodePath): boolean {
  const fn = outermostFunction(p);
  if (!fn || hasNoMemoDirective(fn)) return false;
  const name = functionName(fn);
  return name != null && COMPONENT_OR_HOOK.test(name);
}

const VALUE_BLOCKS = new Set([
  "ConditionalExpression",
  "LogicalExpression",
  "OptionalMemberExpression",
  "OptionalCallExpression",
]);

function scanBailoutPatterns(ast: Ast, rel: string, findings: Map<string, string>): void {
  const flag = (p: NodePath, kind: string, fix: string) => {
    if (!inCompiledFunction(p)) return;
    findings.set(
      `${rel}#bailout:${kind}`,
      `${kind} (line ${p.node.loc?.start.line}) makes the React Compiler skip the whole component — ${fix}`,
    );
  };
  babel.traverse(ast, {
    TryStatement(p) {
      if (p.node.finalizer) flag(p, "try…finally", "use attempt() from @/lib/attempt");
      else if (!p.node.handler) flag(p, "try without catch", "use attempt() from @/lib/attempt");
      else {
        let valueBlock = false;
        p.get("block").traverse({
          enter(q) {
            if (VALUE_BLOCKS.has(q.node.type)) {
              valueBlock = true;
              q.stop();
            }
          },
        });
        if (valueBlock) flag(p, "conditional inside try", "use attempt() from @/lib/attempt");
      }
    },
    Import(p) {
      flag(p, "dynamic import()", "hoist a module-level loader: const loadX = () => import(…)");
    },
    AssignmentExpression(p) {
      const left = p.node.left;
      if (left.type !== "MemberExpression" || left.computed) return;
      if (left.property.type !== "Identifier" || left.object.type !== "Identifier") return;
      if (left.property.name === "current" && isRenderScope(p)) {
        flag(p, "ref write during render", "sync it in useLayoutEffect or use useStableEvent");
      }
    },
  });
}

function scanMemoDeps(ast: Ast, rel: string, findings: Map<string, string>): void {
  babel.traverse(ast, {
    CallExpression(p) {
      const name = calleeName(p.node);
      if (name !== "useMemo" && name !== "useCallback") return;
      const [fnArg, depsArg] = p.get("arguments");
      if (!fnArg || !depsArg?.isArrayExpression()) return;
      if (!fnArg.isArrowFunctionExpression() && !fnArg.isFunctionExpression()) return;
      const refs = freeReferences(fnArg);
      for (const dep of depsArg.get("elements")) {
        const path = memberPath(dep.node as Node);
        if (!path) continue;
        const line = dep.node?.loc?.start.line;
        const key = `${rel}#${path.join(".")}`;
        const binding = dep.scope.getBinding(path[0] as string);
        if (binding?.scope.path.isProgram()) {
          findings.set(key, `${name} dep \`${path.join(".")}\` (line ${line}) is module-scope`);
        } else if (!refs.some((r) => overlaps(r, path))) {
          findings.set(
            key,
            `${name} dep \`${path.join(".")}\` (line ${line}) is not referenced in the callback`,
          );
        }
      }
    },
  });
}

/** Adds this file's findings (`file#key` → message) to `findings`. */
function scanSource(
  code: string,
  rel: string,
  findings: Map<string, string>,
  accessors: Map<string, Set<string>> = new Map(),
): void {
  if (
    code.includes("getContentOverlaysReadyVersion()") &&
    !OVERLAY_VERSION_OWNERS.has(rel) &&
    !rel.startsWith("lib/content-i18n")
  ) {
    findings.set(
      `${rel}#getContentOverlaysReadyVersion`,
      "bare overlay-version read in render — use useContentRead()",
    );
  }
  const hasMemo = /\buse(Memo|Callback)\(/.test(code);
  const mayReadInRender =
    /new Date\(\)|Date\.now\(\)/.test(code) ||
    Object.keys(RENDER_READ_DENYLIST).some((name) => code.includes(`${name}()`)) ||
    [...accessors.keys()].some((id) => code.includes(`"${id}"`));
  const mayBail = /\btry\b|\bimport\(|\.current =/.test(code);
  if (!hasMemo && !mayReadInRender && !mayBail) return;
  const ast = parseSource(code, rel);
  if (!ast) return;
  if (mayReadInRender) scanRenderReads(ast, rel, accessors, findings);
  if (hasMemo) scanMemoDeps(ast, rel, findings);
  if (mayBail) scanBailoutPatterns(ast, rel, findings);
}

describe("React Compiler memo dependencies and render reads", () => {
  const findings = new Map<string, string>();
  let accessors = new Map<string, Set<string>>();
  beforeAll(() => {
    const files = walk(SRC);
    accessors = localizedAccessors(files);
    for (const rel of files) {
      scanSource(readFileSync(join(SRC, rel), "utf8"), rel, findings, accessors);
    }
  }, 180_000);

  it("every memo dep is a real input, and render reads module state reactively", () => {
    const unexpected = [...findings]
      .filter(([key]) => !(key in ALLOW))
      .map(([key, msg]) => `${key.split("#")[0]}: ${msg}`);
    expect(unexpected).toEqual([]);
  });

  it("has no stale allowlist entries", () => {
    expect(Object.keys(ALLOW).filter((key) => !findings.has(key))).toEqual([]);
  });

  it("flags a dep the compiler would drop, not one the callback uses (self-check)", () => {
    const local = new Map<string, string>();
    scanSource(
      `import { useMemo } from "react";
      export function Probe({ lang, slug }: { lang: string; slug: string }) {
        const a = useMemo(() => getTopics(), [lang]);
        const b = useMemo(() => read(() => getTopic(slug)), [read, slug]);
        return a.concat(b);
      }`,
      "probe.tsx",
      local,
    );
    expect([...local.keys()]).toEqual(["probe.tsx#lang"]);
  });

  it("flags compiler-bailout patterns in components, not in plain helpers (self-check)", () => {
    const local = new Map<string, string>();
    scanSource(
      `import { useRef } from "react";
      async function helper() {
        try { return await work(); } finally { done(); }
      }
      export function Probe({ value }: { value: number }) {
        const latest = useRef(value);
        latest.current = value;
        const onPress = async () => {
          const mod = await import("./x");
          try { await mod.run(value ?? 0); } catch { latest.current = 0; }
        };
        return <Button onPress={onPress} />;
      }`,
      "probe.tsx",
      local,
    );
    expect([...local.keys()].sort()).toEqual([
      "probe.tsx#bailout:conditional inside try",
      "probe.tsx#bailout:dynamic import()",
      "probe.tsx#bailout:ref write during render",
    ]);
  });

  it("flags clock and localized-accessor reads in render, not in handlers or initializers (self-check)", () => {
    expect(accessors.get("@/lib/jannah")?.has("getJannahHubTopics")).toBe(true);
    const local = new Map<string, string>();
    scanSource(
      `import { getLocalDateString } from "@munib-tracker/shared/utils";
      import { useMemo, useState } from "react";
      import { getJannahHubTopics } from "@/lib/jannah";
      export function Probe() {
        const today = getLocalDateString();
        const topics = getJannahHubTopics();
        const stamp = useMemo(() => new Date(), []);
        const [picked] = useState(getLocalDateString());
        const read = useContentRead();
        const fresh = useMemo(() => read(getJannahHubTopics), [read]);
        return <Button onPress={() => log(Date.now(), getJannahHubTopics(), today, picked)} />;
      }`,
      "probe.tsx",
      local,
      accessors,
    );
    expect([...local.keys()].sort()).toEqual([
      "probe.tsx#getJannahHubTopics()",
      "probe.tsx#getLocalDateString()",
      "probe.tsx#new Date()",
    ]);
  });
});
