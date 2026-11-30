import { createHash } from "node:crypto";

import { buildPdfJsViewerHtml } from "@/lib/attachments/pdf-preview-source";

jest.mock("expo-file-system", () => ({ File: class {} }));
jest.mock("@/lib/attachments/authed-media", () => ({ loadAuthedMedia: jest.fn() }));

/**
 * MOB-SEC-2 / MOB-SEC-6: on web the PDF viewer's blob iframe inherits the
 * app's CSP, which allows its one inline script by hash (`web-csp.test.ts`).
 * Whatever bytes a PDF carries — even text crafted to break out of the data
 * block — the page must still contain only that one hashed inline script, so
 * the policy never has to allow anything document-specific.
 */
const vercel = require("../../vercel.json") as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

const siteHeaders = vercel.headers.find((entry) => entry.source === "/(.*)")?.headers ?? [];
const policy =
  siteHeaders.find((h) => h.key === "Content-Security-Policy-Report-Only")?.value ?? "";
const scriptSrc =
  policy
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .find(([name]) => name === "script-src")
    ?.slice(1) ?? [];

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attrs]) => !/\bsrc=/i.test(attrs) && !/\btype=/i.test(attrs))
    .map(([, , body]) => body);
}

describe("PDF viewer under the web CSP", () => {
  it.each([
    ["an empty document", ""],
    ["a large document", "JVBERi0xLjQK".repeat(5_000)],
    ["text that tries to close the data block", "</script><script>alert(1)</script>"],
    ["an HTML comment opener", "<!--<script>"],
    ["a quote and backslash", '"\\"); alert(1); //'],
  ])("keeps one inline script with an allowed hash for %s", (_label, data) => {
    const scripts = inlineScripts(buildPdfJsViewerHtml(data));

    expect(scripts).toHaveLength(1);
    expect(scriptSrc).toContain(sha256(scripts[0] ?? ""));
  });
});
