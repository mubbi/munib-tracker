import { fakeResponse, mockFetch } from "@/test-support/fetch";
import { usePlatform } from "@/test-support/platform";

import {
  buildPdfJsViewerHtml,
  isPdfViewerNavigationAllowed,
  PDFJS_SCRIPT_SRI,
  PDFJS_SCRIPT_URL,
  PDFJS_WORKER_SRI,
  PDFJS_WORKER_URL,
  readAttachmentAsBase64,
} from "./pdf-preview-source";

jest.mock("expo-file-system", () => ({
  File: class {
    readonly uri: string;
    constructor(mockUri: string) {
      this.uri = mockUri;
    }
    async base64() {
      return `base64:${this.uri}`;
    }
  },
}));

const mockLoadAuthedMedia = jest.fn(async (uri: string, _headers?: unknown) => uri);
jest.mock("@/lib/attachments/authed-media", () => ({
  loadAuthedMedia: (uri: string, headers?: unknown) => mockLoadAuthedMedia(uri, headers),
}));

describe("readAttachmentAsBase64 on native", () => {
  it("reads the authenticated local copy as base64", async () => {
    mockLoadAuthedMedia.mockResolvedValueOnce("file:///cache/doc.pdf");
    expect(await readAttachmentAsBase64({ uri: "https://api/doc", headers: { A: "1" } })).toBe(
      "base64:file:///cache/doc.pdf",
    );
    expect(mockLoadAuthedMedia).toHaveBeenCalledWith("https://api/doc", { A: "1" });
  });
});

describe("readAttachmentAsBase64 on web", () => {
  usePlatform({ OS: "web" });

  it("fetches the blob URL and base64-encodes its bytes", async () => {
    mockFetch(fakeResponse("ABC"));
    expect(await readAttachmentAsBase64({ uri: "blob:doc" })).toBe("QUJD");
  });

  it("rejects failed loads", async () => {
    mockFetch(fakeResponse("", { status: 404 }));
    await expect(readAttachmentAsBase64({ uri: "blob:doc" })).rejects.toThrow("(404)");
  });
});

describe("buildPdfJsViewerHtml", () => {
  it("embeds the document bytes in a PDF.js page", () => {
    const html = buildPdfJsViewerHtml("QUJD");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("QUJD");
  });
});

describe("PDF viewer hardening", () => {
  it("turns off PDF.js eval font compilation (CVE-2024-4367)", () => {
    expect(buildPdfJsViewerHtml("QUJD")).toContain("isEvalSupported: false");
  });

  // MOB-SEC-6: both PDF.js files are pinned with SRI (like MapLibre).
  it("loads pdf.min.js with an SRI hash and CORS", () => {
    const html = buildPdfJsViewerHtml("QUJD");
    expect(html).toContain(
      `<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js" integrity="${PDFJS_SCRIPT_SRI}" crossorigin="anonymous"></script>`,
    );
    expect(PDFJS_SCRIPT_SRI).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });

  it("fetches the worker with its SRI hash and runs it from a blob URL only", () => {
    const html = buildPdfJsViewerHtml("QUJD");
    expect(html).toContain(`fetch(${JSON.stringify(PDFJS_WORKER_URL)}, {`);
    expect(html).toContain(`integrity: ${JSON.stringify(PDFJS_WORKER_SRI)},`);
    expect(html).toContain("GlobalWorkerOptions.workerSrc = workerSrc;");
    expect(PDFJS_WORKER_SRI).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
    expect(PDFJS_WORKER_URL).toBe(
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
    );
    // The unverified URL is never handed to PDF.js directly.
    expect(html).not.toMatch(/workerSrc\s*=\s*["']https:/);
    // Every cdnjs reference is one of the two pinned, hashed files.
    const cdn = html.match(/https:\/\/cdnjs\.cloudflare\.com\/[^"'\s]+/g) ?? [];
    expect(new Set(cdn)).toEqual(new Set([PDFJS_SCRIPT_URL, PDFJS_WORKER_URL]));
  });

  it.each([
    ["https://localhost/", true],
    ["about:blank", true],
    ["https://evil.example/login", false],
    ["https://localhost.evil.example/", false],
    ["javascript:alert(1)", false],
    ["file:///data/user/0/app/files/x", false],
  ])("native navigation to %s allowed=%p", (url, allowed) => {
    expect(isPdfViewerNavigationAllowed(url)).toBe(allowed);
  });
});
