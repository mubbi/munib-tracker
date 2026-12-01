import { randomUUID } from "node:crypto";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isLoopbackHost, NetworkBlockedError } from "./no-network";

/** The per-worker violation list the guard's `afterEach` reads (see `no-network.ts`). */
type GuardState = { violations: string[]; first?: Error };
const GUARD = Symbol.for("munib-tracker.no-network");

function guardState(): GuardState {
  const state = (process as unknown as { [GUARD]?: GuardState })[GUARD];
  if (!state) throw new Error("no-network guard is not installed in this worker");
  return state;
}

const recorded = () => [...guardState().violations];

const cleanups: Array<() => Promise<void> | void> = [];

/**
 * Registered before the setup file's hook runs (Vitest runs `afterEach` hooks in
 * reverse), so tests that trip the guard on purpose do not fail on it.
 */
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
  const state = guardState();
  state.violations.length = 0;
  state.first = undefined;
});

/** A local IPC server: a Windows named pipe or a unix domain socket. */
async function listenOnIpc(): Promise<string> {
  // Kept short: macOS caps a unix socket path at 104 bytes and its per-user
  // `os.tmpdir()` (/var/folders/…/T/) already takes ~50 of them.
  const name = `mnn-${process.pid}-${randomUUID().slice(0, 8)}`;
  const ipcPath =
    process.platform === "win32"
      ? path.join("\\\\?\\pipe", name)
      : path.join(os.tmpdir(), `${name}.sock`);
  const server = net.createServer((socket) => socket.end("pong"));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(ipcPath, () => resolve());
  });
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return ipcPath;
}

/** Resolves with what the server wrote once the socket closes. */
function readAll(socket: net.Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      data += chunk;
    });
    socket.once("error", reject);
    socket.once("close", () => resolve(data));
  });
}

describe("socket guard — IPC (unix socket / named pipe) is exempt", () => {
  it("allows net.connect({ path })", async () => {
    const ipcPath = await listenOnIpc();
    await expect(readAll(net.connect({ path: ipcPath }))).resolves.toBe("pong");
    expect(recorded()).toEqual([]);
  });

  it("allows Socket#connect(path) with a string path", async () => {
    const ipcPath = await listenOnIpc();
    const socket = new net.Socket();
    const reply = readAll(socket);
    socket.connect(ipcPath);
    await expect(reply).resolves.toBe("pong");
    expect(recorded()).toEqual([]);
  });

  it("allows Socket#connect({ path }) called with options directly", async () => {
    const ipcPath = await listenOnIpc();
    const socket = new net.Socket();
    const reply = readAll(socket);
    socket.connect({ path: ipcPath });
    await expect(reply).resolves.toBe("pong");
    expect(recorded()).toEqual([]);
  });

  it("uses the path, not a remote host passed alongside it", async () => {
    const ipcPath = await listenOnIpc();
    const options = { path: ipcPath, host: "example.com", port: 443 } as net.NetConnectOpts;
    await expect(readAll(net.connect(options))).resolves.toBe("pong");
    expect(recorded()).toEqual([]);
  });
});

describe("socket guard — TCP", () => {
  const blockedConnect = (connect: (socket: net.Socket) => void) => {
    const socket = new net.Socket();
    cleanups.push(() => {
      socket.destroy();
    });
    expect(() => connect(socket)).toThrow(NetworkBlockedError);
  };

  it("blocks a remote host given as options or as (port, host)", () => {
    blockedConnect((s) => s.connect({ host: "example.com", port: 443 }));
    blockedConnect((s) => s.connect(443, "203.0.113.9"));
    expect(recorded()).toEqual(["example.com:443", "203.0.113.9:443"]);
  });

  it("treats an all-digit string as a port, not as an IPC path", () => {
    blockedConnect((s) =>
      (s.connect as unknown as (port: string, host: string) => net.Socket)("443", "example.com"),
    );
    expect(recorded()).toEqual(["example.com:443"]);
  });

  it("blocks local database / cache ports even on loopback", () => {
    blockedConnect((s) => s.connect(5432, "127.0.0.1"));
    blockedConnect((s) => s.connect({ port: 6379 }));
    blockedConnect((s) => s.connect({ host: "localhost", port: 27017 }));
    expect(recorded()).toEqual(["127.0.0.1:5432", "localhost:6379", "localhost:27017"]);
  });

  it("allows an in-process loopback server on an ephemeral port", async () => {
    const server = net.createServer((socket) => socket.end("pong"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as net.AddressInfo;
    await expect(readAll(net.connect(port, "127.0.0.1"))).resolves.toBe("pong");
    expect(recorded()).toEqual([]);
  });
});

describe("fetch guard — inputs", () => {
  it("blocks URL objects and Request-like objects, labelled without the query string", async () => {
    await expect(fetch(new URL("https://example.com/a?token=secret"))).rejects.toBeInstanceOf(
      NetworkBlockedError,
    );
    await expect(
      fetch({ url: "https://example.com/b" } as unknown as RequestInfo),
    ).rejects.toBeInstanceOf(NetworkBlockedError);
    expect(recorded()).toEqual(["fetch https://example.com/a", "fetch https://example.com/b"]);
  });

  it("lets data: URLs through", async () => {
    const response = await fetch("data:text/plain,hello");
    await expect(response.text()).resolves.toBe("hello");
    expect(recorded()).toEqual([]);
  });

  it("leaves a relative URL to fetch itself when there is no base", async () => {
    const error = await fetch("/relative").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(NetworkBlockedError);
    expect(recorded()).toEqual([]);
  });

  it("resolves a relative URL against location (jsdom-style) before checking it", async () => {
    vi.stubGlobal("location", { href: "https://app.example/page" });
    await expect(fetch("/api/x")).rejects.toBeInstanceOf(NetworkBlockedError);
    expect(recorded()).toEqual(["fetch https://app.example/api/x"]);
  });

  // Node ≥ 24.15 (.nvmrc / engines) always has a global WebSocket.
  it("blocks a remote WebSocket", () => {
    expect(() => new WebSocket("wss://example.com/live")).toThrow(NetworkBlockedError);
    expect(recorded()).toEqual(["WebSocket wss://example.com/live"]);
  });
});

describe("isLoopbackHost — edge cases", () => {
  it.each([
    ["", true],
    [null, true],
    ["LOCALHOST", true],
    ["::", true],
    ["[::ffff:127.0.0.1]", true],
    ["127.1", false],
    ["127.0.0.1.example.com", false],
    ["::ffff:7f00:1", false],
  ])("%j -> %j", (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });
});

describe("NetworkBlockedError", () => {
  it("says what was blocked, and keeps the first blocked call as the cause", () => {
    const blocked = new NetworkBlockedError("example.com:443");
    expect(blocked.name).toBe("NetworkBlockedError");
    expect(blocked.message).toMatch(
      /^\[no-network\] Blocked a real network call to example\.com:443\./,
    );
    expect(blocked.cause).toBeUndefined();

    const attempted = new NetworkBlockedError("a, b", true, blocked);
    expect(attempted.message).toMatch(
      /^\[no-network\] This test attempted a real network call to a, b\./,
    );
    expect(attempted.cause).toBe(blocked);
  });
});
