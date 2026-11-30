import { File } from "expo-file-system";
import { Platform } from "react-native";

import { loadAuthedMedia } from "@/lib/attachments/authed-media";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Load attachment bytes as base64 for inline PDF preview.
 * Supports remote API URLs (cookies + optional Bearer) and local file URIs.
 */
export async function readAttachmentAsBase64(options: {
  uri: string;
  headers?: Record<string, string>;
  fileName?: string;
}): Promise<string> {
  // Remote → authenticated local copy (blob: on web, cache file on native).
  const localUri = await loadAuthedMedia(options.uri, options.headers);

  if (Platform.OS === "web") {
    const response = await fetch(localUri);
    if (!response.ok) {
      throw new Error(`Failed to load attachment (${response.status})`);
    }
    return arrayBufferToBase64(await response.arrayBuffer());
  }

  return new File(localUri).base64();
}

/** Base URL the native WebView loads the viewer HTML under (no real host behind it). */
export const PDF_VIEWER_BASE_URL = "https://localhost/";

/**
 * Native WebView navigation guard for the PDF viewer. The viewer is one inline
 * document; anything else (a link or script inside a crafted PDF navigating the
 * frame) is blocked so it can't load a lookalike page inside the app.
 */
export function isPdfViewerNavigationAllowed(url: string): boolean {
  return url.startsWith("about:") || url.startsWith(PDF_VIEWER_BASE_URL);
}

/**
 * PDF.js pinned to one cdnjs build with Subresource Integrity (like MapLibre in
 * `masjid/map-html.ts`): a CDN compromise or MITM can't run script next to the
 * user's private PDF bytes. Hashes are sha384 of the exact 3.11.174 files; the
 * download matched cdnjs's published sha512 (api.cdnjs.com) and the npm
 * `pdfjs-dist@3.11.174` `build/` files byte for byte. Bumping the version
 * means recomputing both:
 *   curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A
 */
export const PDFJS_VERSION = "3.11.174";
const PDFJS_CDN = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;
export const PDFJS_SCRIPT_URL = `${PDFJS_CDN}/pdf.min.js`;
export const PDFJS_WORKER_URL = `${PDFJS_CDN}/pdf.worker.min.js`;
export const PDFJS_SCRIPT_SRI =
  "sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e";
export const PDFJS_WORKER_SRI =
  "sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2";

/**
 * The document bytes travel in a non-executable JSON data block, so the
 * viewer's one inline script is identical for every PDF. On web the blob iframe
 * inherits the app's CSP, which can then allow that script by hash
 * (`vercel.json`, checked by `web-csp.test.ts`). `<` is escaped although base64
 * never contains it, so the block can't be closed early.
 */
function pdfDataJson(base64: string): string {
  return JSON.stringify(base64).replace(/</g, "\\u003c");
}

/**
 * Interactive PDF.js viewer: scroll pages, pinch/wheel zoom, and toolbar controls.
 * Used on web (iframe) and native (WebView) so Chrome's broken iframe PDF chrome is avoided.
 */
export function buildPdfJsViewerHtml(base64: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=6, user-scalable=yes" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; height: 100%;
      background: #111; color: #fff;
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      overscroll-behavior: contain;
    }
    #toolbar {
      position: sticky; top: 0; z-index: 5;
      display: flex; align-items: center; justify-content: center; gap: 8px;
      min-height: 44px; padding: 6px 10px;
      background: rgba(22,22,22,0.96);
      border-bottom: 1px solid rgba(255,255,255,0.12);
      backdrop-filter: blur(8px);
    }
    #toolbar button {
      appearance: none; border: 0; margin: 0;
      width: 36px; height: 36px; border-radius: 10px;
      background: rgba(255,255,255,0.1); color: #fff;
      font-size: 18px; font-weight: 600; line-height: 1;
      cursor: pointer; touch-action: manipulation;
    }
    #toolbar button:active { background: rgba(255,255,255,0.22); }
    #toolbar button:disabled { opacity: 0.35; cursor: default; }
    #zoomLabel {
      min-width: 52px; text-align: center;
      color: rgba(255,255,255,0.85); font-variant-numeric: tabular-nums;
    }
    #pageLabel {
      margin-inline-start: 4px;
      color: rgba(255,255,255,0.55); font-size: 12px;
    }
    #status {
      padding: 24px 16px; text-align: center; color: rgba(255,255,255,0.75);
    }
    #scroller {
      height: calc(100% - 45px); overflow: auto;
      -webkit-overflow-scrolling: touch;
      overscroll-behavior: contain;
      touch-action: pan-x pan-y;
    }
    #pages {
      display: flex; flex-direction: column; align-items: center;
      gap: 14px; padding: 14px 10px 28px;
      transform-origin: top center;
    }
    .page {
      background: #fff;
      box-shadow: 0 2px 10px rgba(0,0,0,0.4);
      max-width: 100%;
    }
    canvas { display: block; width: 100%; height: auto; }
  </style>
  <script src="${PDFJS_SCRIPT_URL}" integrity="${PDFJS_SCRIPT_SRI}" crossorigin="anonymous"></script>
</head>
<body>
  <div id="toolbar" hidden>
    <button type="button" id="zoomOut" aria-label="Zoom out">−</button>
    <span id="zoomLabel">100%</span>
    <button type="button" id="zoomIn" aria-label="Zoom in">+</button>
    <button type="button" id="zoomFit" aria-label="Fit width" title="Fit width">⟷</button>
    <span id="pageLabel"></span>
  </div>
  <div id="status">Loading…</div>
  <div id="scroller" hidden>
    <div id="pages"></div>
  </div>
  <script type="application/json" id="pdf-data">${pdfDataJson(base64)}</script>
  <script>
    (function () {
      var MIN_SCALE = 0.5;
      var MAX_SCALE = 4;
      var SCALE_STEP = 0.25;
      var statusEl = document.getElementById("status");
      var toolbarEl = document.getElementById("toolbar");
      var scrollerEl = document.getElementById("scroller");
      var pagesEl = document.getElementById("pages");
      var zoomLabel = document.getElementById("zoomLabel");
      var pageLabel = document.getElementById("pageLabel");
      var zoomInBtn = document.getElementById("zoomIn");
      var zoomOutBtn = document.getElementById("zoomOut");
      var zoomFitBtn = document.getElementById("zoomFit");
      var pdfDoc = null;
      var currentScale = 1;
      var fitScale = 1;
      var renderToken = 0;
      var pinchStartDist = 0;
      var pinchStartScale = 1;
      var livePinchScale = null;

      function setStatus(msg) {
        statusEl.style.display = msg ? "block" : "none";
        statusEl.textContent = msg || "";
      }

      function updateChrome(displayScale) {
        var shown = displayScale != null ? displayScale : currentScale;
        zoomLabel.textContent = Math.round(shown * 100) + "%";
        zoomOutBtn.disabled = currentScale <= MIN_SCALE + 0.001;
        zoomInBtn.disabled = currentScale >= MAX_SCALE - 0.001;
        if (pdfDoc) {
          pageLabel.textContent = pdfDoc.numPages + (pdfDoc.numPages === 1 ? " page" : " pages");
        }
      }

      function fitWidthScale(page) {
        var base = page.getViewport({ scale: 1 });
        var available = Math.max(120, (scrollerEl.clientWidth || window.innerWidth) - 24);
        return Math.max(MIN_SCALE, Math.min(2.5, available / base.width));
      }

      function renderAll() {
        if (!pdfDoc) return Promise.resolve();
        var token = ++renderToken;
        var scrollRatio =
          scrollerEl.scrollHeight > 0
            ? scrollerEl.scrollTop / Math.max(1, scrollerEl.scrollHeight - scrollerEl.clientHeight)
            : 0;
        pagesEl.innerHTML = "";
        updateChrome();

        var chain = Promise.resolve();
        for (var p = 1; p <= pdfDoc.numPages; p++) {
          (function (pageNum) {
            chain = chain.then(function () {
              if (token !== renderToken) return;
              return pdfDoc.getPage(pageNum).then(function (page) {
                if (token !== renderToken) return;
                var viewport = page.getViewport({ scale: currentScale });
                var wrap = document.createElement("div");
                wrap.className = "page";
                wrap.style.width = viewport.width + "px";
                var canvas = document.createElement("canvas");
                var ctx = canvas.getContext("2d", { alpha: false });
                var outputScale = Math.min(2, window.devicePixelRatio || 1);
                canvas.width = Math.floor(viewport.width * outputScale);
                canvas.height = Math.floor(viewport.height * outputScale);
                canvas.style.width = viewport.width + "px";
                canvas.style.height = viewport.height + "px";
                wrap.appendChild(canvas);
                pagesEl.appendChild(wrap);
                var transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
                return page.render({
                  canvasContext: ctx,
                  viewport: viewport,
                  transform: transform,
                }).promise;
              });
            });
          })(p);
        }
        return chain.then(function () {
          if (token !== renderToken) return;
          requestAnimationFrame(function () {
            var maxScroll = Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight);
            scrollerEl.scrollTop = scrollRatio * maxScroll;
          });
        });
      }

      function setScale(next) {
        var clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next / 0.05) * 0.05));
        pagesEl.style.transform = "";
        livePinchScale = null;
        if (Math.abs(clamped - currentScale) < 0.001) {
          updateChrome();
          return;
        }
        currentScale = clamped;
        return renderAll();
      }

      function distance(touches) {
        var a = touches[0];
        var b = touches[1];
        var dx = a.clientX - b.clientX;
        var dy = a.clientY - b.clientY;
        return Math.sqrt(dx * dx + dy * dy);
      }

      zoomInBtn.addEventListener("click", function () {
        setScale(currentScale + SCALE_STEP);
      });
      zoomOutBtn.addEventListener("click", function () {
        setScale(currentScale - SCALE_STEP);
      });
      zoomFitBtn.addEventListener("click", function () {
        setScale(fitScale);
      });

      scrollerEl.addEventListener(
        "wheel",
        function (event) {
          if (!(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          var delta = event.deltaY > 0 ? -SCALE_STEP / 2 : SCALE_STEP / 2;
          setScale(currentScale + delta);
        },
        { passive: false },
      );

      scrollerEl.addEventListener(
        "touchstart",
        function (event) {
          if (event.touches.length === 2) {
            pinchStartDist = distance(event.touches);
            pinchStartScale = currentScale;
          }
        },
        { passive: true },
      );
      scrollerEl.addEventListener(
        "touchmove",
        function (event) {
          if (event.touches.length !== 2 || !pinchStartDist) return;
          event.preventDefault();
          var ratio = distance(event.touches) / pinchStartDist;
          livePinchScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pinchStartScale * ratio));
          // Cheap live preview; crisp re-render happens on touchend.
          pagesEl.style.transform = "scale(" + livePinchScale / currentScale + ")";
          updateChrome(livePinchScale);
        },
        { passive: false },
      );
      scrollerEl.addEventListener(
        "touchend",
        function () {
          if (pinchStartDist && livePinchScale != null) {
            setScale(livePinchScale);
          }
          pinchStartDist = 0;
          livePinchScale = null;
        },
        { passive: true },
      );

      var lastTap = 0;
      scrollerEl.addEventListener("click", function () {
        var now = Date.now();
        if (now - lastTap < 280) {
          setScale(Math.abs(currentScale - fitScale) < 0.05 ? fitScale * 1.75 : fitScale);
        }
        lastTap = now;
      });

      // A worker can't carry an integrity attribute (PDF.js wraps a cross-origin
      // workerSrc in importScripts), so fetch it with SRI and hand PDF.js a blob URL
      // of the verified bytes. Fails closed: no verified worker, no render.
      function loadVerifiedWorker() {
        return fetch(${JSON.stringify(PDFJS_WORKER_URL)}, {
          integrity: ${JSON.stringify(PDFJS_WORKER_SRI)},
          mode: "cors",
          credentials: "omit",
        }).then(function (res) {
          if (!res.ok) throw new Error("PDF.js worker HTTP " + res.status);
          return res.text();
        }).then(function (code) {
          return URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        });
      }

      try {
        // pdf.min.js failing its integrity check never runs, so pdfjsLib is missing.
        if (typeof pdfjsLib === "undefined") throw new Error("PDF.js unavailable");
        var raw = atob(JSON.parse(document.getElementById("pdf-data").textContent));
        var bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        loadVerifiedWorker().then(function (workerSrc) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
          // isEvalSupported:false — PDF.js 3.x compiles font paths with eval/new Function,
          // which a crafted PDF can abuse to run script (CVE-2024-4367, fixed in 4.2.67).
          return pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
        }).then(function (pdf) {
          pdfDoc = pdf;
          return pdf.getPage(1).then(function (page) {
            fitScale = fitWidthScale(page);
            currentScale = fitScale;
            toolbarEl.hidden = false;
            scrollerEl.hidden = false;
            setStatus("");
            return renderAll();
          });
        }).catch(function (err) {
          setStatus("Could not render PDF");
          console.error(err);
        });
      } catch (err) {
        setStatus("Could not render PDF");
        console.error(err);
      }
    })();
  </script>
</body>
</html>`;
}
