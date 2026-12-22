import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { ModelSources } from "@munib-tracker/shared/remote-config";

/**
 * Health of the Qur'an practice listener's download sources (D91), for the
 * remote-config page: which hosts still serve each pinned file, so ops can add
 * a source before the last one goes. Two levels:
 *
 * - {@link probeModelSource} — a HEAD (or a 1-byte ranged GET when HEAD is
 *   refused): status, size and CORS. Cheap; used by "Check sources".
 * - {@link verifyModelSource} — downloads the whole file and compares size and
 *   SHA-256 with the pin. Run on every new admin URL before it is saved, so a
 *   wrong URL never reaches the app (which would skip it anyway — this just
 *   tells the admin now instead of every user later).
 *
 * The admin server fetches admin-typed URLs, so every hop (redirects included)
 * must resolve to a public address: no IP literals, localhost or private ranges.
 */

export type PinnedModelFile = {
  fileName: string;
  url: string;
  mirrors: string[];
  webUrl?: string;
  bytes: number;
  sha256: string;
};

export type ModelSourceRole = "admin" | "bundled" | "mirror" | "web";

export type ModelSourceProblem =
  | "gone"
  | "http_error"
  | "size_mismatch"
  | "checksum_mismatch"
  | "unreachable"
  | "timeout"
  | "blocked_host"
  | "too_many_redirects";

export type ModelSourceCheck = {
  url: string;
  host: string;
  role: ModelSourceRole;
  ok: boolean;
  problem: ModelSourceProblem | null;
  status: number | null;
  /** Size the host reports (or downloaded, when verifying). */
  bytes: number | null;
  /** Whether a browser may fetch it (every hop sends Access-Control-Allow-Origin). */
  cors: boolean | null;
  ms: number;
};

export type HealthDeps = {
  fetch: typeof fetch;
  /** All addresses a host name resolves to. */
  resolve: (hostname: string) => Promise<string[]>;
  now: () => number;
};

export const PROBE_TIMEOUT_MS = 10_000;
export const VERIFY_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 5;
/** Sent so CORS-enabled hosts answer with Access-Control-Allow-Origin. */
const PROBE_ORIGIN = "https://my.munibtracker.app";
const USER_AGENT = "munib-admin-source-check/1";

export const PROBLEM_LABEL: Record<ModelSourceProblem, string> = {
  gone: "Gone (404 / 410)",
  http_error: "HTTP error",
  size_mismatch: "Wrong size",
  checksum_mismatch: "Wrong bytes (SHA-256)",
  unreachable: "Unreachable",
  timeout: "Timed out",
  blocked_host: "Not a public host",
  too_many_redirects: "Too many redirects",
};

export const defaultHealthDeps: HealthDeps = {
  fetch: (...args) => fetch(...args),
  resolve: async (hostname) =>
    (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => a.address),
  now: Date.now,
};

/** Every source the app may try for one file, in the app's order (admin first). */
export function listModelSources(
  file: PinnedModelFile,
  adminSources: ModelSources,
): { url: string; role: ModelSourceRole }[] {
  const out: { url: string; role: ModelSourceRole }[] = [];
  const add = (url: string, role: ModelSourceRole) => {
    if (!out.some((s) => s.url === url)) out.push({ url, role });
  };
  for (const url of adminSources[file.sha256] ?? []) add(url, "admin");
  add(file.url, "bundled");
  for (const url of file.mirrors) add(url, "mirror");
  if (file.webUrl) add(file.webUrl, "web");
  return out;
}

const PRIVATE_RANGES = (() => {
  const list = new BlockList();
  for (const [net, prefix] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 3],
  ] as const) {
    list.addSubnet(net, prefix, "ipv4");
  }
  for (const [net, prefix] of [
    ["::", 127],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ] as const) {
    list.addSubnet(net, prefix, "ipv6");
  }
  return list;
})();

/** True for loopback, link-local, private, CGNAT, multicast and reserved addresses. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  const family = isIP(address);
  if (family === 4) return PRIVATE_RANGES.check(address, "ipv4");
  if (family === 6) return PRIVATE_RANGES.check(address, "ipv6");
  return true;
}

/** A host name (never an IP literal) whose every address is public. */
export async function isPublicHost(hostname: string, deps: HealthDeps): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || isIP(host) || host === "localhost" || !host.includes(".")) return false;
  if (/\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return false;
  try {
    const addresses = await deps.resolve(host);
    return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a));
  } catch {
    return false;
  }
}

class CheckFailure extends Error {
  constructor(
    readonly problem: ModelSourceProblem,
    readonly status: number | null = null,
  ) {
    super(problem);
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

/**
 * One request with redirects followed by hand, so each hop's host is checked
 * and its CORS header seen. Returns the final response and whether every hop
 * allowed a cross-origin read.
 */
async function request(
  url: string,
  init: { method: "HEAD" | "GET"; range?: string; signal: AbortSignal },
  deps: HealthDeps,
): Promise<{ response: Response; cors: boolean }> {
  let current = url;
  let cors = true;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:" || !(await isPublicHost(parsed.hostname, deps))) {
      throw new CheckFailure("blocked_host");
    }
    const headers: Record<string, string> = { Origin: PROBE_ORIGIN, "User-Agent": USER_AGENT };
    if (init.range) headers.Range = init.range;
    const response = await deps.fetch(current, {
      method: init.method,
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: init.signal,
    });
    const allow = response.headers.get("access-control-allow-origin");
    if (allow !== "*" && allow !== PROBE_ORIGIN) cors = false;
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => {});
      current = new URL(location, current).toString();
      continue;
    }
    return { response, cors };
  }
  throw new CheckFailure("too_many_redirects");
}

function failureOf(error: unknown, signal: AbortSignal): CheckFailure {
  if (error instanceof CheckFailure) return error;
  if (signal.aborted) return new CheckFailure("timeout");
  return new CheckFailure("unreachable");
}

function statusProblem(status: number): ModelSourceProblem | null {
  if (status === 404 || status === 410) return "gone";
  return status >= 200 && status < 300 ? null : "http_error";
}

function sizeFrom(response: Response): number | null {
  const total = /\/(\d+)$/.exec(response.headers.get("content-range") ?? "")?.[1];
  const raw =
    total ?? response.headers.get("x-linked-size") ?? response.headers.get("content-length");
  const n = raw == null ? Number.NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Status, size and CORS of one source, without downloading the file. */
export async function probeModelSource(
  url: string,
  role: ModelSourceRole,
  file: PinnedModelFile,
  deps: HealthDeps = defaultHealthDeps,
): Promise<ModelSourceCheck> {
  const started = deps.now();
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const base = { url, host: hostOf(url), role };
  try {
    let { response, cors } = await request(url, { method: "HEAD", signal }, deps);
    // Some hosts refuse HEAD; a 1-byte range reports the total in Content-Range.
    if ([403, 405, 501].includes(response.status)) {
      ({ response, cors } = await request(
        url,
        { method: "GET", range: "bytes=0-0", signal },
        deps,
      ));
      await response.body?.cancel().catch(() => {});
    }
    const bytes = sizeFrom(response);
    const problem =
      statusProblem(response.status) ??
      (bytes != null && bytes !== file.bytes ? "size_mismatch" : null);
    return {
      ...base,
      ok: problem == null,
      problem,
      status: response.status,
      bytes,
      cors,
      ms: deps.now() - started,
    };
  } catch (error) {
    const failure = failureOf(error, signal);
    return {
      ...base,
      ok: false,
      problem: failure.problem,
      status: failure.status,
      bytes: null,
      cors: null,
      ms: deps.now() - started,
    };
  }
}

/** Downloads one source and checks its size and SHA-256 against the pin. */
export async function verifyModelSource(
  url: string,
  role: ModelSourceRole,
  file: PinnedModelFile,
  deps: HealthDeps = defaultHealthDeps,
): Promise<ModelSourceCheck> {
  const started = deps.now();
  const signal = AbortSignal.timeout(VERIFY_TIMEOUT_MS);
  const base = { url, host: hostOf(url), role };
  let status: number | null = null;
  let cors: boolean | null = null;
  let bytes = 0;
  try {
    const result = await request(url, { method: "GET", signal }, deps);
    status = result.response.status;
    cors = result.cors;
    const bad = statusProblem(status);
    if (bad || !result.response.body) {
      await result.response.body?.cancel().catch(() => {});
      throw new CheckFailure(bad ?? "http_error", status);
    }
    const hash = createHash("sha256");
    const reader = result.response.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      // Never read past the pinned size: a wrong URL could be anything.
      if (bytes > file.bytes) {
        await reader.cancel().catch(() => {});
        throw new CheckFailure("size_mismatch", status);
      }
      hash.update(value);
    }
    const problem =
      bytes !== file.bytes
        ? "size_mismatch"
        : hash.digest("hex") !== file.sha256.toLowerCase()
          ? "checksum_mismatch"
          : null;
    return { ...base, ok: problem == null, problem, status, bytes, cors, ms: deps.now() - started };
  } catch (error) {
    const failure = failureOf(error, signal);
    return {
      ...base,
      ok: false,
      problem: failure.problem,
      status: failure.status ?? status,
      bytes: bytes || null,
      cors,
      ms: deps.now() - started,
    };
  }
}

/** Probes every source of `files` (a few at a time) and groups the results per file. */
export async function checkModelFiles(
  files: readonly PinnedModelFile[],
  adminSources: ModelSources,
  deps: HealthDeps = defaultHealthDeps,
  concurrency = 6,
): Promise<Map<string, ModelSourceCheck[]>> {
  const jobs = files.flatMap((file) =>
    listModelSources(file, adminSources).map((source) => ({ file, source })),
  );
  const results: ModelSourceCheck[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      const job = jobs[i];
      if (!job) break;
      results[i] = await probeModelSource(job.source.url, job.source.role, job.file, deps);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  const byFile = new Map<string, ModelSourceCheck[]>();
  jobs.forEach((job, i) => {
    const list = byFile.get(job.file.sha256) ?? [];
    const result = results[i];
    if (result) list.push(result);
    byFile.set(job.file.sha256, list);
  });
  return byFile;
}

/** One line per file for the page: how many of its sources answered correctly. */
export function summarizeChecks(checks: readonly ModelSourceCheck[]): {
  up: number;
  total: number;
  level: "ok" | "degraded" | "down";
} {
  const up = checks.filter((c) => c.ok).length;
  return {
    up,
    total: checks.length,
    level: up === 0 ? "down" : up < checks.length ? "degraded" : "ok",
  };
}

/**
 * Downloads every URL in `urls` that isn't already saved (`previous`) and returns
 * the ones that don't serve the pinned bytes. Already-saved URLs aren't fetched
 * again, so removing or reordering sources never waits on a download.
 */
export async function verifyNewModelSources(
  file: PinnedModelFile,
  urls: readonly string[],
  previous: readonly string[],
  deps: HealthDeps = defaultHealthDeps,
): Promise<ModelSourceCheck[]> {
  const fresh = urls.filter((url) => !previous.includes(url));
  const checks = await Promise.all(fresh.map((url) => verifyModelSource(url, "admin", file, deps)));
  return checks.filter((check) => !check.ok);
}
