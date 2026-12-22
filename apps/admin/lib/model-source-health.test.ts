import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  checkModelFiles,
  type HealthDeps,
  isPrivateAddress,
  isPublicHost,
  listModelSources,
  type PinnedModelFile,
  probeModelSource,
  summarizeChecks,
  verifyModelSource,
  verifyNewModelSources,
} from "./model-source-health";

const BODY = new TextEncoder().encode("pinned listener bytes");
const FILE: PinnedModelFile = {
  fileName: "m.onnx",
  url: "https://github.example/release/m.onnx",
  mirrors: ["https://mirror.example/m.onnx", "https://github.example/release/m.onnx"],
  webUrl: "https://web.example/m.onnx",
  bytes: BODY.length,
  sha256: createHash("sha256").update(BODY).digest("hex"),
};

type Reply = {
  status?: number;
  headers?: Record<string, string>;
  body?: Uint8Array<ArrayBuffer> | null;
};

/** fetch stub answering by URL (+ method); unknown URLs throw like a dead host. */
function fakeFetch(routes: Record<string, Reply | ((init: RequestInit) => Reply)>) {
  return vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const route = routes[`${init.method ?? "GET"} ${url}`] ?? routes[url];
    if (!route) throw new TypeError("fetch failed");
    const reply = typeof route === "function" ? route(init) : route;
    return new Response(reply.body === undefined ? null : reply.body, {
      status: reply.status ?? 200,
      headers: reply.headers,
    });
  });
}

function deps(
  routes: Parameters<typeof fakeFetch>[0],
  addresses: Record<string, string[]> = {},
): HealthDeps & { fetch: ReturnType<typeof fakeFetch> } {
  let t = 0;
  return {
    fetch: fakeFetch(routes) as never,
    resolve: async (host) => addresses[host] ?? ["93.184.216.34"],
    now: () => (t += 5),
  };
}

const sized = (n = FILE.bytes, extra: Record<string, string> = {}) => ({
  headers: { "content-length": String(n), ...extra },
});

describe("listModelSources", () => {
  it("lists admin, bundled, mirror then web sources once each, in the app's order", () => {
    const admin = { [FILE.sha256]: ["https://admin.example/m.onnx", FILE.url] };
    expect(listModelSources(FILE, admin)).toEqual([
      { url: "https://admin.example/m.onnx", role: "admin" },
      { url: FILE.url, role: "admin" },
      { url: "https://mirror.example/m.onnx", role: "mirror" },
      { url: "https://web.example/m.onnx", role: "web" },
    ]);
    expect(listModelSources(FILE, {})[0]).toEqual({ url: FILE.url, role: "bundled" });
  });
});

describe("public host guard", () => {
  it.each([
    ["127.0.0.1", true],
    ["10.1.2.3", true],
    ["172.20.0.1", true],
    ["192.168.1.1", true],
    ["169.254.169.254", true],
    ["100.64.0.1", true],
    ["::1", true],
    ["fd00::1", true],
    ["fe80::1", true],
    ["::ffff:10.0.0.1", true],
    ["not-an-ip", true],
    ["93.184.216.34", false],
    ["2606:4700::1111", false],
  ])("isPrivateAddress(%s) = %s", (address, expected) => {
    expect(isPrivateAddress(address)).toBe(expected);
  });

  it("accepts only names that resolve to public addresses", async () => {
    const d = deps(
      {},
      { "inside.example": ["10.0.0.5"], "mixed.example": ["1.1.1.1", "127.0.0.1"] },
    );
    expect(await isPublicHost("cdn.example", d)).toBe(true);
    for (const host of ["8.8.8.8", "[::1]", "localhost", "intranet", "box.local", "svc.internal"]) {
      expect(await isPublicHost(host, d)).toBe(false);
    }
    expect(await isPublicHost("inside.example", d)).toBe(false);
    expect(await isPublicHost("mixed.example", d)).toBe(false);
    expect(
      await isPublicHost("nxdomain.example", {
        ...d,
        resolve: async () => {
          throw new Error("ENOTFOUND");
        },
      }),
    ).toBe(false);
  });
});

describe("probeModelSource", () => {
  it("follows redirects, reads the size and notes browser access per hop", async () => {
    const d = deps({
      [`HEAD ${FILE.url}`]: {
        status: 302,
        headers: { location: "https://objects.example/blob?sig=1" },
      },
      "HEAD https://objects.example/blob?sig=1": sized(FILE.bytes, {
        "access-control-allow-origin": "*",
      }),
    });
    const check = await probeModelSource(FILE.url, "bundled", FILE, d);
    expect(check).toMatchObject({
      ok: true,
      problem: null,
      status: 200,
      bytes: FILE.bytes,
      host: "github.example",
      // The redirect itself sent no CORS header, so a browser can't use it.
      cors: false,
    });
    expect(d.fetch.mock.calls[0]?.[1]).toMatchObject({ method: "HEAD", redirect: "manual" });
  });

  it("reports CORS when every hop allows it, using the linked size", async () => {
    const d = deps({
      [`HEAD ${FILE.webUrl}`]: {
        headers: {
          "access-control-allow-origin": "https://my.munibtracker.app",
          "x-linked-size": String(FILE.bytes),
        },
      },
    });
    expect(await probeModelSource(FILE.webUrl ?? "", "web", FILE, d)).toMatchObject({
      ok: true,
      cors: true,
    });
  });

  it("falls back to a 1-byte ranged GET when HEAD is refused", async () => {
    const d = deps({
      [`HEAD ${FILE.url}`]: { status: 405 },
      [`GET ${FILE.url}`]: (init) => {
        expect((init.headers as Record<string, string>).Range).toBe("bytes=0-0");
        return {
          status: 206,
          headers: { "content-range": `bytes 0-0/${FILE.bytes}` },
          body: BODY.slice(0, 1),
        };
      },
    });
    expect(await probeModelSource(FILE.url, "bundled", FILE, d)).toMatchObject({
      ok: true,
      status: 206,
      bytes: FILE.bytes,
    });
  });

  it.each([
    ["a missing file", { status: 404 }, "gone"],
    ["a removed file", { status: 410 }, "gone"],
    ["a server error", { status: 503 }, "http_error"],
    ["a different file", sized(FILE.bytes + 1), "size_mismatch"],
  ])("flags %s", async (_label, reply, problem) => {
    const d = deps({ [`HEAD ${FILE.url}`]: reply });
    expect(await probeModelSource(FILE.url, "bundled", FILE, d)).toMatchObject({
      ok: false,
      problem,
    });
  });

  it("passes a host that sends no size (bytes are checked on download)", async () => {
    const d = deps({ [`HEAD ${FILE.url}`]: {} });
    expect(await probeModelSource(FILE.url, "bundled", FILE, d)).toMatchObject({
      ok: true,
      bytes: null,
    });
  });

  it("flags unreachable hosts, private redirects and redirect loops", async () => {
    expect(await probeModelSource(FILE.url, "bundled", FILE, deps({}))).toMatchObject({
      ok: false,
      problem: "unreachable",
    });

    const toPrivate = deps(
      { [`HEAD ${FILE.url}`]: { status: 302, headers: { location: "https://metadata.example/" } } },
      { "metadata.example": ["169.254.169.254"] },
    );
    expect(await probeModelSource(FILE.url, "bundled", FILE, toPrivate)).toMatchObject({
      problem: "blocked_host",
    });
    expect(toPrivate.fetch).toHaveBeenCalledTimes(1);

    const loop = deps({ [`HEAD ${FILE.url}`]: { status: 301, headers: { location: FILE.url } } });
    expect(await probeModelSource(FILE.url, "bundled", FILE, loop)).toMatchObject({
      problem: "too_many_redirects",
    });

    const downgrade = deps({
      [`HEAD ${FILE.url}`]: { status: 302, headers: { location: "http://plain.example/m" } },
    });
    expect(await probeModelSource(FILE.url, "bundled", FILE, downgrade)).toMatchObject({
      problem: "blocked_host",
    });
  });
});

describe("verifyModelSource", () => {
  it("accepts the exact pinned bytes", async () => {
    const d = deps({ [`GET ${FILE.url}`]: { body: BODY } });
    expect(await verifyModelSource(FILE.url, "admin", FILE, d)).toMatchObject({
      ok: true,
      bytes: FILE.bytes,
      status: 200,
    });
  });

  it.each([
    ["same size, other bytes", { body: new Uint8Array(BODY.length) }, "checksum_mismatch"],
    ["too short", { body: BODY.slice(1) }, "size_mismatch"],
    ["too long (stops reading)", { body: new Uint8Array(BODY.length * 4) }, "size_mismatch"],
    ["a missing file", { status: 404, body: null }, "gone"],
    ["a server error", { status: 500, body: null }, "http_error"],
  ])("rejects %s", async (_label, reply, problem) => {
    const d = deps({ [`GET ${FILE.url}`]: reply });
    expect(await verifyModelSource(FILE.url, "admin", FILE, d)).toMatchObject({
      ok: false,
      problem,
    });
  });

  it("rejects an unreachable host", async () => {
    expect(await verifyModelSource(FILE.url, "admin", FILE, deps({}))).toMatchObject({
      ok: false,
      problem: "unreachable",
      status: null,
    });
  });
});

describe("verifyNewModelSources", () => {
  it("downloads only URLs that aren't saved yet and returns the failures", async () => {
    const d = deps({
      "GET https://good.example/m": { body: BODY },
      "GET https://bad.example/m": { status: 404, body: null },
    });
    const failed = await verifyNewModelSources(
      FILE,
      ["https://saved.example/m", "https://good.example/m", "https://bad.example/m"],
      ["https://saved.example/m"],
      d,
    );
    expect(failed.map((f) => [f.host, f.problem])).toEqual([["bad.example", "gone"]]);
    expect(d.fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "https://good.example/m",
      "https://bad.example/m",
    ]);
  });
});

describe("checkModelFiles / summarizeChecks", () => {
  it("probes every source of every file and groups them per file", async () => {
    const other: PinnedModelFile = {
      ...FILE,
      sha256: "b".repeat(64),
      mirrors: [],
      webUrl: undefined,
    };
    const d = deps({
      [`HEAD ${FILE.url}`]: sized(),
      "HEAD https://mirror.example/m.onnx": { status: 404 },
      [`HEAD ${FILE.webUrl}`]: sized(),
    });
    const byFile = await checkModelFiles([FILE, other], {}, d, 2);
    const first = byFile.get(FILE.sha256) ?? [];
    expect(first.map((c) => [c.role, c.ok])).toEqual([
      ["bundled", true],
      ["mirror", false],
      ["web", true],
    ]);
    expect(summarizeChecks(first)).toEqual({ up: 2, total: 3, level: "degraded" });
    expect(byFile.get(other.sha256)).toHaveLength(1);
    expect(summarizeChecks([first[0], first[2]].filter((c) => c != null))).toMatchObject({
      level: "ok",
    });
    expect(summarizeChecks([first[1]].filter((c) => c != null))).toMatchObject({ level: "down" });
  });
});
