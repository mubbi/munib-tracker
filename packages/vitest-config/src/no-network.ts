/**
 * Vitest setup file: tests never reach a real network or remote service.
 *
 * Wired into every Vitest config via `setupFiles: [NO_NETWORK_SETUP]`
 * (`@munib-tracker/vitest-config/ci`). It closes every egress path a Node or
 * jsdom test can take:
 *
 * - `net.Socket#connect` — the chokepoint under `http`, `https`, `http2`, `tls`,
 *   `undici` / global `fetch`, database and Redis drivers, `web-push`, APNs …
 * - global `fetch`, `WebSocket`, `EventSource` and jsdom's `XMLHttpRequest`, so
 *   the failure names the URL instead of surfacing as a generic "fetch failed".
 * - `dns` (`lookup`, `lookupService`, every `resolve*` / `reverse`, the
 *   promise API and `Resolver` instances) for non-loopback names — a lookup is
 *   itself egress (DNS exfiltration) even when no socket follows.
 * - `dgram` (UDP) `send` / `connect` to non-loopback addresses.
 * - `child_process` launches of network tools (`curl`, `wget`, `ssh`, `git
 *   fetch`, `npm install`, `npx` …), also inside a shell command line. Other
 *   launches (`node script.mjs`, Biome, `git ls-files`) still run — unguarded,
 *   so this closes the common escape, not every one (`process-egress.ts`).
 * - `worker_threads.Worker`: refused unless the test allows its script with
 *   `allowTestWorkerScript()` — a worker is a fresh realm without these patches.
 *
 * Only loopback hosts are allowed (supertest / in-process Nest servers in the
 * API e2e suite listen on an ephemeral localhost port; SQLite is in-memory).
 * Every blocked attempt throws a `NetworkBlockedError` *and* is recorded; the
 * `afterEach` hook below fails the test even when product code swallowed the
 * error (e.g. a best-effort push send inside `try/catch`).
 *
 * Mock instead: `vi.stubGlobal("fetch", vi.fn(...))`, `vi.spyOn(globalThis,
 * "fetch")`, or `vi.mock()` the client module. Those replace the guarded global,
 * so a mocked test never sees the guard.
 *
 * Escape hatch for opt-in, local-only evals: `TEST_ALLOW_NETWORK=1`. It is
 * refused when `CI` is set, so a stray variable in a workflow can never switch
 * the guard off silently.
 */
import child_process from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import worker_threads from "node:worker_threads";
import { afterEach } from "vitest";

import { networkCommandInScript, networkCommandOfLaunch } from "./process-egress";

export class NetworkBlockedError extends Error {
  constructor(targets: string, attempted = false, cause?: Error) {
    super(
      `[no-network] ${attempted ? "This test attempted" : "Blocked"} a real network call to ${targets}. ` +
        "Mock it (vi.stubGlobal('fetch', …) / vi.mock the client) — tests must never reach a real API or service.",
      cause ? { cause } : undefined,
    );
    this.name = "NetworkBlockedError";
  }
}

const GUARD = Symbol.for("munib-tracker.no-network");
const WORKER_ALLOWLIST = Symbol.for("munib-tracker.no-network.worker-allowlist");

/**
 * Loopback is allowed for in-process test servers (supertest), but not for a
 * developer's locally running Postgres / Redis / MySQL / Mongo / Memcached:
 * those are real services too — tests use in-memory SQLite and mocks.
 */
const LOCAL_SERVICE_PORTS = new Set([5432, 6379, 6380, 3306, 27017, 11211]);

type GuardState = { violations: string[]; first?: Error };

/** Loopback only: in-process test servers, never a remote host. */
export function isLoopbackHost(host: string | undefined | null): boolean {
  if (host == null || host === "") return true; // net defaults to localhost
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "::1" ||
    h === "::" ||
    h === "0.0.0.0" ||
    h === "::ffff:127.0.0.1" ||
    /^127(\.\d{1,3}){3}$/.test(h)
  );
}

function hostOfUrl(input: unknown): { host: string; label: string } | null {
  let raw: string;
  if (typeof input === "string") raw = input;
  else if (input instanceof URL) raw = input.href;
  else if (input && typeof input === "object" && "url" in input) raw = String(input.url);
  else raw = String(input);
  try {
    const base = (globalThis as { location?: { href?: string } }).location?.href;
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "file:") {
      return null;
    }
    return { host: url.hostname, label: url.origin + url.pathname };
  } catch {
    // Relative URL without a base: not a network target we can resolve.
    return null;
  }
}

function socketTarget(args: unknown[]): { host?: string; path?: string; port?: unknown } {
  // Node normalizes internal calls to `connect([options, cb])`.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === "object") {
    const o = first as { host?: string; path?: string; port?: unknown };
    return { host: o.host, path: o.path, port: o.port };
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return { path: first };
  return { port: first, host: typeof args[1] === "string" ? args[1] : undefined };
}

function install(state: GuardState) {
  const block = (target: string) => {
    state.violations.push(target);
    const error = new NetworkBlockedError(target);
    state.first ??= error; // reported as the cause: its stack names the caller
    return error;
  };

  const proto = net.Socket.prototype as net.Socket & { [GUARD]?: boolean };
  if (!proto[GUARD]) {
    const realConnect = proto.connect;
    proto.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
      const { host, path, port } = socketTarget(args);
      if (!path && (!isLoopbackHost(host) || LOCAL_SERVICE_PORTS.has(Number(port)))) {
        throw block(`${host ?? "localhost"}:${String(port)}`);
      }
      return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as typeof proto.connect;
    proto[GUARD] = true;
  }

  const g = globalThis as Record<string, unknown>;

  const realFetch = g.fetch as ((...a: unknown[]) => Promise<unknown>) | undefined;
  if (realFetch && !(realFetch as { [GUARD]?: boolean })[GUARD]) {
    const guardedFetch = (input: unknown, init?: unknown) => {
      const target = hostOfUrl(input);
      if (target && !isLoopbackHost(target.host)) {
        return Promise.reject(block(`fetch ${target.label}`));
      }
      return realFetch(input, init);
    };
    Object.assign(guardedFetch, { [GUARD]: true });
    g.fetch = guardedFetch;
  }

  for (const name of ["WebSocket", "EventSource"] as const) {
    const Real = g[name] as (new (...a: unknown[]) => object) | undefined;
    if (!Real || (Real as { [GUARD]?: boolean })[GUARD]) continue;
    const Guarded = class extends Real {
      static readonly [GUARD] = true;
      constructor(...args: unknown[]) {
        const target = hostOfUrl(args[0]);
        if (target && !isLoopbackHost(target.host)) throw block(`${name} ${target.label}`);
        super(...args);
      }
    };
    g[name] = Guarded;
  }

  const Xhr = g.XMLHttpRequest as { prototype: { open: (...a: unknown[]) => void } } | undefined;
  const xhrProto = Xhr?.prototype as
    | ({ open: (...a: unknown[]) => void } & { [GUARD]?: boolean })
    | undefined;
  if (xhrProto && !xhrProto[GUARD]) {
    const realOpen = xhrProto.open;
    xhrProto.open = function guardedOpen(this: unknown, ...args: unknown[]) {
      const target = hostOfUrl(args[1]);
      if (target && !isLoopbackHost(target.host)) {
        throw block(`XMLHttpRequest ${target.label}`);
      }
      return realOpen.apply(this, args);
    };
    xhrProto[GUARD] = true;
  }

  installDnsGuard(block);
  installDgramGuard(block);
  installChildProcessGuard(block);
  installWorkerGuard(block);
  // ESM named imports of builtins (`import { lookup } from "node:dns"`) are
  // snapshots of the CommonJS exports — refresh them so they see the patches.
  syncBuiltinESMExports();
}

type Launch = { file: string; args: readonly string[]; shell: boolean };

function launchOf(file: unknown, rest: readonly unknown[]): Launch {
  const args = Array.isArray(rest[0]) ? (rest[0] as unknown[]).map(String) : [];
  const options = (Array.isArray(rest[0]) ? rest[1] : rest[0]) as { shell?: unknown } | undefined;
  return {
    file: String(file),
    args,
    shell: !!(options && typeof options === "object" && options.shell),
  };
}

/**
 * Refuses `child_process` launches of network tools (`curl`, `wget`, `ssh`,
 * `git fetch`, `npm install`, `npx`, `Invoke-WebRequest` …), directly or inside
 * a shell command line. Everything else — `node script.mjs`, `git ls-files`,
 * Biome, esbuild, the runner's own workers — still runs (see `process-egress.ts`).
 */
function installChildProcessGuard(block: Block): void {
  const cp = child_process as unknown as Patchable;
  if (cp[GUARD]) return;
  const describe = (name: string, command: string, args: readonly string[]) =>
    `child_process.${name} ${[command, ...args].join(" ").slice(0, 120)}`;
  // `spawn` / `spawnSync` / `execFile` / `execFileSync`: (file, args?, options?).
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"] as const) {
    const real = cp[name] as (...a: unknown[]) => unknown;
    cp[name] = function guardedLaunch(this: unknown, file: unknown, ...rest: unknown[]) {
      const launch = launchOf(file, rest);
      if (networkCommandOfLaunch(launch.file, launch.args, launch.shell)) {
        throw block(describe(name, launch.file, launch.args));
      }
      return real.call(this, file, ...rest);
    };
  }
  // `exec` / `execSync`: a shell command line.
  for (const name of ["exec", "execSync"] as const) {
    const real = cp[name] as (...a: unknown[]) => unknown;
    cp[name] = function guardedExec(this: unknown, command: unknown, ...rest: unknown[]) {
      if (networkCommandInScript(String(command))) throw block(describe(name, String(command), []));
      return real.call(this, command, ...rest);
    };
  }
  cp[GUARD] = true;
}

type WorkerScriptPattern = string | RegExp;
/**
 * Kept on the `worker_threads` module object (one per process), so the patched
 * constructor and every copy of this module (setup file vs a test's import)
 * read the same allowlist.
 */
function sharedWorkerAllowlist(): Set<WorkerScriptPattern> {
  const host = worker_threads as unknown as { [WORKER_ALLOWLIST]?: Set<WorkerScriptPattern> };
  let allowlist = host[WORKER_ALLOWLIST];
  if (!allowlist) {
    allowlist = new Set();
    host[WORKER_ALLOWLIST] = allowlist;
  }
  return allowlist;
}
const allowedWorkerScripts = sharedWorkerAllowlist();

/**
 * Lets a test start `worker_threads` workers whose script matches `pattern`
 * (a substring of the path / URL, or a RegExp). A worker is a fresh realm
 * without this guard, so only allow scripts that never touch the network.
 * Returns a function that removes the entry again (call it in `afterEach`).
 */
export function allowTestWorkerScript(pattern: WorkerScriptPattern): () => void {
  allowedWorkerScripts.add(pattern);
  return () => {
    allowedWorkerScripts.delete(pattern);
  };
}

function workerScriptLabel(script: unknown, options: unknown): string {
  if ((options as { eval?: unknown } | undefined)?.eval) return "<eval>";
  return script instanceof URL ? script.href : String(script);
}

function isAllowedWorkerScript(label: string): boolean {
  for (const pattern of allowedWorkerScripts) {
    if (typeof pattern === "string" ? label.includes(pattern) : pattern.test(label)) return true;
  }
  return false;
}

/**
 * `new Worker(…)` starts a realm without these patches, so workers are refused
 * unless their script was allowed with {@link allowTestWorkerScript}. (No code
 * under test starts one today; the runners' own workers are created outside
 * the test realm and are unaffected.)
 */
function installWorkerGuard(block: Block): void {
  const wt = worker_threads as unknown as Patchable;
  if (wt[GUARD]) return;
  const RealWorker = worker_threads.Worker;
  class GuardedWorker extends RealWorker {
    constructor(script: string | URL, options?: worker_threads.WorkerOptions) {
      const label = workerScriptLabel(script, options);
      if (!isAllowedWorkerScript(label)) {
        throw block(`worker_threads.Worker ${label} (allow it with allowTestWorkerScript)`);
      }
      super(script, options);
    }
  }
  wt.Worker = GuardedWorker;
  wt[GUARD] = true;
}

const DNS_RESOLVE_METHODS = [
  "resolve",
  "resolve4",
  "resolve6",
  "resolveAny",
  "resolveCaa",
  "resolveCname",
  "resolveMx",
  "resolveNaptr",
  "resolveNs",
  "resolvePtr",
  "resolveSoa",
  "resolveSrv",
  "resolveTlsa",
  "resolveTxt",
  "reverse",
] as const;

type Patchable = Record<string, unknown> & { [GUARD]?: boolean };
type Block = (target: string) => NetworkBlockedError;

/**
 * Wraps `target[name]` so a call whose first argument is a non-loopback host
 * fails: callback APIs throw synchronously (like the socket guard), promise
 * APIs reject.
 */
function guardHostMethod(
  target: Patchable,
  name: string,
  label: string,
  block: Block,
  mode: "throw" | "reject",
): void {
  const real = target[name];
  if (typeof real !== "function" || (real as { [GUARD]?: boolean })[GUARD]) return;
  const guarded = function guardedDns(this: unknown, ...args: unknown[]) {
    const host = typeof args[0] === "string" ? args[0] : undefined;
    if (host !== undefined && !isLoopbackHost(host)) {
      const error = block(`${label} ${host}`);
      if (mode === "reject") return Promise.reject(error);
      throw error;
    }
    return (real as (...a: unknown[]) => unknown).apply(this, args);
  };
  Object.assign(guarded, { [GUARD]: true });
  target[name] = guarded;
}

function installDnsGuard(block: Block): void {
  const callbackApi = dns as unknown as Patchable;
  const promiseApi = dns.promises as unknown as Patchable;
  for (const name of ["lookup", "lookupService", ...DNS_RESOLVE_METHODS]) {
    guardHostMethod(callbackApi, name, `dns.${name}`, block, "throw");
    guardHostMethod(promiseApi, name, `dns.promises.${name}`, block, "reject");
  }
  // `new dns.Resolver()` instances use the prototype methods.
  const resolverProtos: Array<[Patchable, string, "throw" | "reject"]> = [
    [dns.Resolver.prototype as unknown as Patchable, "dns.Resolver", "throw"],
    [dns.promises.Resolver.prototype as unknown as Patchable, "dns.promises.Resolver", "reject"],
  ];
  for (const [proto, label, mode] of resolverProtos) {
    for (const name of DNS_RESOLVE_METHODS) {
      guardHostMethod(proto, name, `${label}#${name}`, block, mode);
    }
  }
}

/** The address string a `dgram` `send` / `connect` call targets (the msg is never it). */
function dgramAddress(args: unknown[], skipFirst: boolean): string | undefined {
  const rest = skipFirst ? args.slice(1) : args;
  const address = rest.find((arg) => typeof arg === "string");
  return typeof address === "string" ? address : undefined;
}

function installDgramGuard(block: Block): void {
  const proto = dgram.Socket.prototype as unknown as Patchable;
  if (proto[GUARD]) return;
  for (const [name, skipFirst] of [
    ["send", true],
    ["connect", false],
  ] as const) {
    const real = proto[name] as (...a: unknown[]) => unknown;
    proto[name] = function guardedDgram(this: unknown, ...args: unknown[]) {
      // No address = the socket's connected peer (already checked) or localhost.
      const address = dgramAddress(args, skipFirst);
      if (address !== undefined && !isLoopbackHost(address)) {
        throw block(`dgram.${name} ${address}`);
      }
      return real.apply(this, args);
    };
  }
  proto[GUARD] = true;
}

/** `CI` as GitHub Actions and most providers set it (`"true"` / `"1"`), not `"false"` / `"0"`. */
function isCiEnv(env: NodeJS.ProcessEnv): boolean {
  const ci = env.CI?.trim().toLowerCase();
  return ci !== undefined && ci !== "" && ci !== "false" && ci !== "0";
}

/**
 * Whether the guard installs for this environment. `TEST_ALLOW_NETWORK=1`
 * disables it locally; under `CI` that escape hatch is refused with an error.
 */
export function isNetworkGuardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.TEST_ALLOW_NETWORK !== "1") return true;
  if (isCiEnv(env)) {
    throw new Error(
      "[no-network] TEST_ALLOW_NETWORK=1 is not allowed when CI is set — tests in CI " +
        "must never reach the network. Remove it from the workflow / environment.",
    );
  }
  return false;
}

if (isNetworkGuardEnabled()) {
  // One state per worker process: the patched builtins outlive a test file's
  // module graph, so the next file must read the same violation list.
  const host = process as unknown as { [GUARD]?: GuardState };
  host[GUARD] ??= { violations: [] };
  const state = host[GUARD];
  install(state);

  afterEach(() => {
    if (state.violations.length === 0) return;
    const seen = [...new Set(state.violations)];
    const cause = state.first;
    state.violations.length = 0;
    state.first = undefined;
    throw new NetworkBlockedError(seen.join(", "), true, cause);
  });
}
