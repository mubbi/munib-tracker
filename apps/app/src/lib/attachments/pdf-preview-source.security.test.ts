import {
  buildPdfJsViewerHtml,
  isPdfViewerNavigationAllowed,
  PDF_VIEWER_BASE_URL,
  PDFJS_SCRIPT_SRI,
  PDFJS_WORKER_SRI,
} from "./pdf-preview-source";

jest.mock("expo-file-system", () => ({ File: class {} }));
jest.mock("@/lib/attachments/authed-media", () => ({ loadAuthedMedia: jest.fn() }));

/**
 * MOB-SEC-6: the PDF viewer page runs next to the user's private PDF bytes, so
 * the bytes stay inert data, PDF.js only runs from hashed (SRI) files, and the
 * native WebView never navigates away from the inline document.
 */

const HOSTILE = "</script><script>alert(document.cookie)</script><!--";

/** The text inside `<script id="pdf-data">…</script>`. */
function dataBlock(html: string): string {
  const match = /<script type="application\/json" id="pdf-data">([\s\S]*?)<\/script>/.exec(html);
  if (!match) throw new Error("no pdf-data block");
  return match[1] as string;
}

describe("document bytes stay data", () => {
  it("escapes < so the data block can't be closed early", () => {
    const html = buildPdfJsViewerHtml(HOSTILE);
    const block = dataBlock(html);

    expect(block).not.toContain("<");
    expect(html).not.toContain("<script>alert");
    // The viewer reads back exactly what it was given.
    expect(JSON.parse(block)).toBe(HOSTILE);
  });

  it("keeps exactly one executable inline script and the two pinned external ones", () => {
    const html = buildPdfJsViewerHtml(HOSTILE);
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map(([, attrs]) => attrs ?? "");

    expect(scripts.filter((attrs) => /type="application\/json"/.test(attrs))).toHaveLength(1);
    const external = scripts.filter((attrs) => /\bsrc=/.test(attrs));
    expect(external).toHaveLength(1);
    expect(external[0]).toContain(`integrity="${PDFJS_SCRIPT_SRI}"`);
    expect(external[0]).toContain('crossorigin="anonymous"');
    expect(scripts.filter((attrs) => !/\bsrc=|\btype=/.test(attrs))).toHaveLength(1);
  });

  it("fetches the worker without credentials and only with its SRI hash", () => {
    const html = buildPdfJsViewerHtml("QUJD");
    expect(html).toContain(`integrity: ${JSON.stringify(PDFJS_WORKER_SRI)}`);
    expect(html).toContain('credentials: "omit"');
    expect(html).toContain('mode: "cors"');
  });

  it("fails closed: a missing PDF.js or worker shows an error instead of rendering", () => {
    const html = buildPdfJsViewerHtml("QUJD");
    expect(html).toContain(
      'if (typeof pdfjsLib === "undefined") throw new Error("PDF.js unavailable")',
    );
    expect(html).toContain('if (!res.ok) throw new Error("PDF.js worker HTTP " + res.status)');
  });
});

describe("native navigation guard", () => {
  it.each([
    [PDF_VIEWER_BASE_URL, true],
    [`${PDF_VIEWER_BASE_URL}#page=2`, true],
    ["about:srcdoc", true],
    ["https://localhost", false],
    ["https://localhost:8443/", false],
    ["http://localhost/", false],
    ["https://localhost@evil.example/", false],
    ["HTTPS://evil.example/", false],
    ["data:text/html,<script>alert(1)</script>", false],
    ["intent://scan#Intent;scheme=zxing;end", false],
    ["munib-tracker://kids/link?token=mtl_x", false],
    ["", false],
  ])("allows %s: %p", (url, allowed) => {
    expect(isPdfViewerNavigationAllowed(url)).toBe(allowed);
  });
});
