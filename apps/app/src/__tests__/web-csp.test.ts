import { createHash } from "node:crypto";
import {
  buildPdfJsViewerHtml,
  PDFJS_SCRIPT_URL,
  PDFJS_WORKER_URL,
} from "@/lib/attachments/pdf-preview-source";
import { BOOT_THEME_SCRIPT } from "@/lib/boot/cold-start";
import { LOCALE_PATH_BOOT_SCRIPT } from "@/lib/locale-path";
import { buildMasjidMapHtml, MAPLIBRE_VERSION } from "@/lib/masjid/map-html";

jest.mock("expo-file-system", () => ({ File: class {} }));
jest.mock("@/lib/attachments/authed-media", () => ({ loadAuthedMedia: jest.fn() }));

/**
 * MOB-SEC-2: the Expo web export ships a real `Content-Security-Policy-Report-Only`
 * (`vercel.json`) next to the enforced frame/object/base policy. It is report-only
 * on purpose — violations show in the browser console instead of breaking the app
 * — and this suite keeps it honest: every inline script the build emits is allowed
 * by hash (so editing one fails here until its hash is updated), the CDN script
 * paths match the pinned versions, and nothing re-enables inline/eval scripts.
 */
const vercel = require("../../vercel.json") as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const pkg = require("../../package.json") as { dependencies: Record<string, string> };

const siteHeaders = vercel.headers.find((entry) => entry.source === "/(.*)")?.headers ?? [];
const header = (key: string) => siteHeaders.find((h) => h.key === key)?.value;

function directives(policy: string | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of (policy ?? "").split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out.set(name, values);
  }
  return out;
}

const reportOnly = directives(header("Content-Security-Policy-Report-Only"));
const scriptSrc = reportOnly.get("script-src") ?? [];

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/** Executable inline `<script>` bodies (no `src`, no data `type`) in an HTML document. */
function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attrs]) => !/\bsrc=/i.test(attrs) && !/\btype=/i.test(attrs))
    .map(([, , body]) => body);
}

/** Expo Router's static export adds this hydration flag to every page (`<script id="_R_">`). */
const EXPO_ROUTER_HYDRATE_SCRIPT = "globalThis.__EXPO_ROUTER_HYDRATE__=true;";

const MAP_INPUT = {
  me: { lat: 24.86, lon: 67.0 },
  masjids: [{ key: "node/1", lat: 24.861, lon: 67.001, name: "Masjid Noor", home: true }],
  dark: true,
  colors: {
    background: "#0B1A14",
    pin: "#2E9E6B",
    pinBorder: "#FFF",
    home: "#D9A343",
    me: "#4C8FD9",
  },
  youLabel: "You",
};

describe("web Content-Security-Policy (vercel.json)", () => {
  it("sends HSTS with includeSubDomains and preload (max-age >= 1 year)", () => {
    const hsts = header("Strict-Transport-Security") ?? "";
    expect(Number(/max-age=(\d+)/.exec(hsts)?.[1])).toBeGreaterThanOrEqual(31_536_000);
    expect(hsts).toContain("includeSubDomains");
    expect(hsts).toContain("preload");
  });

  it("keeps the enforced frame / object / base policy exactly as it was", () => {
    expect(header("Content-Security-Policy")).toBe(
      "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
    );
  });

  it("adds a report-only policy with a real default-src and script-src", () => {
    expect(reportOnly.get("default-src")).toEqual(["'self'"]);
    expect(scriptSrc[0]).toBe("'self'");
    expect(reportOnly.get("object-src")).toEqual(["'none'"]);
    expect(reportOnly.get("base-uri")).toEqual(["'self'"]);
    expect(reportOnly.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("never allows inline or eval'd script (WebAssembly compile only)", () => {
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).not.toContain("https:");
    expect(scriptSrc).not.toContain("*");
    // onnxruntime-web (recitation) and tesseract.js (timetable OCR) compile WASM.
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
  });

  it.each([
    ["the locale-path boot script (+html.tsx)", LOCALE_PATH_BOOT_SCRIPT],
    ["the theme boot script (+html.tsx)", BOOT_THEME_SCRIPT],
    ["Expo Router's hydration flag", EXPO_ROUTER_HYDRATE_SCRIPT],
  ])("allows %s by hash", (_label, script) => {
    expect(scriptSrc).toContain(sha256(script));
  });

  // The PDF viewer (blob: iframe) and the masjid map (srcdoc iframe) inherit this
  // policy on web, so their one inline script must be static and hashed too.
  it("allows the PDF viewer script by hash, the same for every document", () => {
    const [first, ...rest] = inlineScripts(buildPdfJsViewerHtml("QUJD"));
    expect(rest).toEqual([]);
    expect(inlineScripts(buildPdfJsViewerHtml("JVBERi0xLjQK"))).toEqual([first]);
    expect(scriptSrc).toContain(sha256(first ?? ""));
  });

  it("allows the masjid map script by hash, the same for every map", () => {
    const [first, ...rest] = inlineScripts(buildMasjidMapHtml(MAP_INPUT));
    expect(rest).toEqual([]);
    expect(inlineScripts(buildMasjidMapHtml({ ...MAP_INPUT, dark: false, masjids: [] }))).toEqual([
      first,
    ]);
    expect(scriptSrc).toContain(sha256(first ?? ""));
  });

  it("lists exactly the inline-script hashes above (no stale ones)", () => {
    const expected = [
      LOCALE_PATH_BOOT_SCRIPT,
      BOOT_THEME_SCRIPT,
      EXPO_ROUTER_HYDRATE_SCRIPT,
      ...inlineScripts(buildPdfJsViewerHtml("QUJD")),
      ...inlineScripts(buildMasjidMapHtml(MAP_INPUT)),
    ].map(sha256);
    expect(scriptSrc.filter((v) => v.startsWith("'sha256-")).sort()).toEqual(expected.sort());
  });

  it("pins third-party script hosts to the exact versioned paths the app loads", () => {
    const tesseract = pkg.dependencies["tesseract.js"]?.replace(/^\^|~/, "");
    const external = scriptSrc.filter((v) => v.startsWith("https://"));
    expect(external.sort()).toEqual(
      [
        PDFJS_SCRIPT_URL.replace(/pdf\.min\.js$/, ""),
        `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/`,
        // tesseract.js spawns a blob worker that importScripts() these (inherits the policy).
        `https://cdn.jsdelivr.net/npm/tesseract.js@v${tesseract}/`,
        `https://cdn.jsdelivr.net/npm/tesseract.js-core@v${tesseract}/`,
      ].sort(),
    );
    expect(PDFJS_WORKER_URL.startsWith(PDFJS_SCRIPT_URL.replace(/pdf\.min\.js$/, ""))).toBe(true);
    // The worker is fetched (with SRI) from inside the viewer.
    expect(reportOnly.get("connect-src")).toContain("https://cdnjs.cloudflare.com");
  });

  it("lets the app reach its API, Sentry and content CDNs", () => {
    const connect = reportOnly.get("connect-src") ?? [];
    for (const origin of [
      "'self'",
      "https://api.munibtracker.app",
      "https://*.ingest.us.sentry.io",
      "https://cdn.jsdelivr.net",
      "https://raw.githubusercontent.com",
      "https://api.quran.com",
      "https://api.open-meteo.com",
      "https://tiles.openfreemap.org",
    ]) {
      expect(connect).toContain(origin);
    }
    expect(reportOnly.get("worker-src")).toEqual(["'self'", "blob:"]);
    expect(reportOnly.get("frame-src")).toEqual(["'self'", "blob:"]);
  });

  it("has no report endpoint yet (reports would carry page URLs with link tokens)", () => {
    expect(reportOnly.has("report-uri")).toBe(false);
    expect(reportOnly.has("report-to")).toBe(false);
  });
});
