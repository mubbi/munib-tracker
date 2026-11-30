import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn<(path: string) => boolean>(),
  readFileSync: vi.fn<(path: string, enc: string) => string>(),
  writeFileSync: vi.fn<(path: string, data: string) => void>(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, ...fsMocks };
});

const SCRIPT = resolve(__dirname, "../../scripts/indexnow.ts");
const KEY = "413e0ed5370853ba9114f22952893236";

const SITEMAP = `<urlset>
<url><loc>https://munibtracker.app/en/new</loc><lastmod>2026-11-28</lastmod></url>
<url><loc>https://munibtracker.app/en/mid</loc><lastmod>2026-11-25</lastmod></url>
<url><loc>https://munibtracker.app/en/old</loc><lastmod>2026-10-01</lastmod></url>
</urlset>`;

type FakeResponse = { ok: boolean; status: number; text: () => Promise<string> };
const response = (status: number, body = ""): FakeResponse => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
});

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<FakeResponse>>();
const originalArgv = process.argv;
let logSpy: MockInstance<typeof console.log>;
let errorSpy: MockInstance<typeof console.error>;
let exitSpy: MockInstance<typeof process.exit>;

/** Routes the script's three requests: sitemap, key file and the IndexNow POST. */
function routeFetch({
  sitemap = response(200, SITEMAP),
  key = response(200, `${KEY}\n`),
  submit = response(200),
}: {
  sitemap?: FakeResponse;
  key?: FakeResponse;
  submit?: FakeResponse;
} = {}) {
  fetchMock.mockImplementation(async (url) => {
    if (url.endsWith("/sitemap.xml")) return sitemap;
    if (url.endsWith(`/${KEY}.txt`)) return key;
    return submit;
  });
}

/** Imports the script as if run via `node scripts/indexnow.ts …args` and lets `main()` settle. */
async function runCli(args: string[], argv1: string = SCRIPT) {
  vi.resetModules();
  process.argv = [originalArgv[0] ?? "node", argv1, ...args];
  await import("../../scripts/indexnow");
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

const logged = () => logSpy.mock.calls.map((c) => String(c[0]));
const postBodies = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
  fsMocks.existsSync.mockReturnValue(false);
  logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
});

afterEach(() => {
  process.argv = originalArgv;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  fsMocks.existsSync.mockReset();
  fsMocks.readFileSync.mockReset();
  fsMocks.writeFileSync.mockReset();
});

describe("indexnow CLI", () => {
  it("skips sitemap entries without a <loc>", async () => {
    const { parseSitemap } = await import("../../scripts/indexnow");
    expect(
      parseSitemap(
        "<url><lastmod>2026-11-01</lastmod></url><url><loc>https://a.test/x</loc></url>",
      ),
    ).toEqual([{ loc: "https://a.test/x" }]);
  });

  it("does nothing when imported rather than run", async () => {
    routeFetch();
    await runCli([], "");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("defaults to the last 7 days, submits and records today's ping", async () => {
    routeFetch();
    await runCli([]);
    expect(fetchMock).toHaveBeenCalledWith("https://munibtracker.app/sitemap.xml");
    expect(logged()[0]).toBe("2 URL(s) changed since 2026-11-23 on https://munibtracker.app");
    expect(postBodies()).toEqual([
      {
        url: "https://api.indexnow.org/indexnow",
        body: {
          host: "munibtracker.app",
          key: KEY,
          keyLocation: `https://munibtracker.app/${KEY}.txt`,
          urlList: ["https://munibtracker.app/en/new", "https://munibtracker.app/en/mid"],
        },
      },
    ]);
    expect(logged()).toContain("Submitted 2 URL(s): HTTP 200");
    expect(fsMocks.writeFileSync).toHaveBeenCalledWith(
      expect.stringMatching(/\.indexnow-last\.json$/),
      '{"date":"2026-11-30"}\n',
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("uses the last ping date and only prints URLs on --dry-run", async () => {
    fsMocks.existsSync.mockReturnValue(true);
    fsMocks.readFileSync.mockReturnValue('{"date":"2026-11-26"}');
    routeFetch();
    await runCli(["--dry-run"]);
    expect(logged()).toEqual([
      "1 URL(s) changed since 2026-11-26 on https://munibtracker.app",
      "  https://munibtracker.app/en/new",
    ]);
    expect(postBodies()).toEqual([]);
    expect(fsMocks.writeFileSync).not.toHaveBeenCalled();
  });

  it("falls back to 7 days when the state file has no date", async () => {
    fsMocks.existsSync.mockReturnValue(true);
    fsMocks.readFileSync.mockReturnValue("{}");
    routeFetch();
    await runCli(["--dry-run"]);
    expect(logged()[0]).toBe("2 URL(s) changed since 2026-11-23 on https://munibtracker.app");
  });

  it("--since overrides the last ping and the site URL comes from the env", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://staging.munib.test/");
    fsMocks.existsSync.mockReturnValue(true);
    fsMocks.readFileSync.mockReturnValue('{"date":"2026-11-29"}');
    routeFetch({ submit: response(202) });
    await runCli(["--since", "2026-09-01"]);
    expect(fetchMock).toHaveBeenCalledWith("https://staging.munib.test/sitemap.xml");
    expect(logged()[0]).toBe("3 URL(s) changed since 2026-09-01 on https://staging.munib.test");
    // The sitemap's URLs are on another host, so the request lists none of them.
    expect(postBodies()[0]?.body.urlList).toEqual([]);
    expect(logged()).toContain("Submitted 0 URL(s): HTTP 202");
  });

  it("--all submits every URL", async () => {
    routeFetch();
    await runCli(["--all", "--dry-run"]);
    expect(logged()[0]).toBe("3 URL(s) changed (all) on https://munibtracker.app");
  });

  it("stops without checking the key when nothing changed", async () => {
    routeFetch();
    await runCli(["--since", "2027-01-01"]);
    expect(logged()).toEqual(["0 URL(s) changed since 2027-01-01 on https://munibtracker.app"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("exits 1 when the sitemap request fails", async () => {
    routeFetch({ sitemap: response(500) });
    await runCli([]);
    expect(errorSpy).toHaveBeenCalledWith("Sitemap: HTTP 500");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("exits 1 when the key file is missing", async () => {
    routeFetch({ key: response(404) });
    await runCli([]);
    expect(errorSpy).toHaveBeenCalledWith(
      `Key file https://munibtracker.app/${KEY}.txt is not served — deploy first.`,
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(postBodies()).toEqual([]);
  });

  it("exits 1 when the key file serves another key", async () => {
    routeFetch({ key: response(200, "not-the-key") });
    await runCli([]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("is not served"));
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("exits 1 when IndexNow rejects the submission", async () => {
    routeFetch({ submit: response(422, "Unprocessable") });
    await runCli([]);
    expect(errorSpy).toHaveBeenCalledWith("IndexNow: HTTP 422 Unprocessable");
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(fsMocks.writeFileSync).not.toHaveBeenCalled();
  });

  it("prints non-Error failures as-is", async () => {
    fetchMock.mockRejectedValue("offline");
    await runCli([]);
    expect(errorSpy).toHaveBeenCalledWith("offline");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
