import { deferred } from "@/test-support/async";
import { createMemoryStorage, installBrowser } from "@/test-support/browser";

import {
  clearOcrBrowserData,
  ocrAvailability,
  ocrDownloadAccepted,
  readRegion,
  recognizeEnhanced,
  recognizeImage,
  releaseRegionReader,
} from "./recognize.web";

/* ------------------------------------------------------------ tesseract.js */

type Word = {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
};

const mockTesseract = {
  /** When false the module has no `default` export (the namespace itself is used). */
  withDefault: true,
  createWorker: jest.fn(),
  PSM: { SINGLE_LINE: "7" },
};

jest.mock("tesseract.js", () => {
  const api = {
    createWorker: (...args: unknown[]) => mockTesseract.createWorker(...args),
    PSM: mockTesseract.PSM,
  };
  // Spelled out (no object spread): a getter after a spread would be evaluated once.
  const namespace = { __esModule: true, createWorker: api.createWorker, PSM: api.PSM };
  Object.defineProperty(namespace, "default", {
    get: () => (mockTesseract.withDefault ? api : undefined),
  });
  return namespace;
});

function fakeWorker(
  options: {
    words?: Word[];
    blocks?: null;
    texts?: Array<{ text: string; confidence: number }>;
    terminateFails?: boolean;
  } = {},
) {
  const texts = [...(options.texts ?? [])];
  return {
    recognize: jest.fn(async () => {
      const next = texts.shift() ?? { text: "", confidence: 0 };
      return {
        data: {
          text: next.text,
          confidence: next.confidence,
          blocks:
            options.blocks === null
              ? null
              : [{ paragraphs: [{ lines: [{ words: options.words ?? [] }] }] }],
        },
      };
    }),
    setParameters: jest.fn(async () => {}),
    terminate: jest.fn(async () => {
      if (options.terminateFails) throw new Error("already gone");
    }),
  };
}

/* ------------------------------------------------------- browser stand-ins */

type Pixels = { width: number; height: number; lit: (x: number, y: number) => boolean };

/**
 * RGBA pixels on a `background` grey: on a dark board `lit` pixels are bright
 * amber LEDs, on light paper they are dark ink.
 */
function rgba({ width, height, lit }: Pixels, background = 15) {
  const ink: [number, number, number] = background > 128 ? [20, 20, 20] : [250, 180, 0];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const on = lit(x, y);
      data[i] = on ? ink[0] : background;
      data[i + 1] = on ? ink[1] : background;
      data[i + 2] = on ? ink[2] : background;
      data[i + 3] = 255;
    }
  }
  return data;
}

function installEnvironment(
  options: {
    natural?: { width: number; height: number };
    /** Brightness of the unlit pixels: dark board (15) or light paper (240). */
    background?: number;
    noContext?: boolean;
    noDocument?: boolean;
    noImage?: boolean;
    storage?: unknown;
  } = {},
) {
  const natural = options.natural ?? { width: 400, height: 200 };
  const canvases: Array<{ width: number; height: number; ctx: ReturnType<typeof fakeContext> }> =
    [];
  function fakeContext() {
    return {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      fillStyle: "",
      drawImage: jest.fn(),
      fillRect: jest.fn(),
      putImageData: jest.fn(),
      getImageData: jest.fn((_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        // A bright bar across the middle: "digits" on the board.
        data: rgba(
          { width, height, lit: (_px, py) => py > height / 3 && py < (height * 2) / 3 },
          options.background ?? 15,
        ),
      })),
    };
  }
  class FakeImage {
    naturalWidth = natural.width;
    naturalHeight = natural.height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(uri: string) {
      void Promise.resolve().then(() =>
        uri.includes("broken") ? this.onerror?.() : this.onload?.(),
      );
    }
  }
  class FakeImageData {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  }
  const document = {
    createElement: jest.fn(() => {
      const ctx = fakeContext();
      const canvas = {
        width: 0,
        height: 0,
        ctx,
        getContext: jest.fn(() => (options.noContext ? null : ctx)),
      };
      canvases.push(canvas);
      return canvas;
    }),
  };
  const restore = installBrowser({
    window: {
      Image: options.noImage ? undefined : FakeImage,
      ImageData: FakeImageData,
      document: options.noDocument ? undefined : document,
      localStorage: options.storage === undefined ? createMemoryStorage() : options.storage,
    },
  });
  return { restore, canvases, document };
}

let env: ReturnType<typeof installEnvironment> | null = null;
function setup(options: Parameters<typeof installEnvironment>[0] = {}) {
  env = installEnvironment(options);
  return env;
}

beforeEach(async () => {
  mockTesseract.withDefault = true;
  mockTesseract.createWorker.mockReset();
  await releaseRegionReader();
});
afterEach(() => {
  env?.restore();
  env = null;
});

const WORD: Word = { text: "5:30", confidence: 87, bbox: { x0: 10, y0: 20, x1: 60, y1: 45 } };
const RECT = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

/* ------------------------------------------------------------------- tests */

describe("web OCR availability and consent", () => {
  it("is WASM in a browser with WebAssembly", () => {
    setup();
    expect(ocrAvailability()).toBe("wasm");
  });

  it("is unavailable without WebAssembly", () => {
    const restore = installBrowser({ window: { WebAssembly: undefined } });
    try {
      expect(ocrAvailability()).toBe("unavailable");
    } finally {
      restore();
    }
  });

  it("is unavailable outside a browser window", () => {
    const restore = installBrowser({ window: { window: undefined } });
    let availability: string;
    try {
      availability = ocrAvailability();
    } finally {
      restore();
    }
    expect(availability).toBe("unavailable");
  });

  it("is not accepted when storage is missing or blocked", () => {
    setup({ storage: null });
    expect(ocrDownloadAccepted()).toBe(false);
    env?.restore();
    setup({
      storage: {
        getItem: () => {
          throw new Error("SecurityError");
        },
      },
    });
    expect(ocrDownloadAccepted()).toBe(false);
  });
});

describe("clearOcrBrowserData", () => {
  it("finishes even when storage is blocked and there is no IndexedDB", async () => {
    setup({
      storage: {
        removeItem: () => {
          throw new Error("SecurityError");
        },
      },
    });
    const restore = installBrowser({ window: { indexedDB: undefined } });
    try {
      await expect(clearOcrBrowserData()).resolves.toBeUndefined();
    } finally {
      restore();
    }
  });

  it.each(["onerror", "onblocked"] as const)(
    "resolves when the delete reports %s",
    async (event) => {
      setup();
      const request: Record<string, (() => void) | null> = {};
      const deleteDatabase = jest.fn(() => {
        setTimeout(() => request[event]?.(), 0);
        return request;
      });
      const restore = installBrowser({ window: { indexedDB: { deleteDatabase } } });
      try {
        await expect(clearOcrBrowserData()).resolves.toBeUndefined();
      } finally {
        restore();
      }
      expect(deleteDatabase).toHaveBeenCalledTimes(1);
    },
  );

  it("resolves when IndexedDB throws", async () => {
    setup();
    const deleteDatabase = jest.fn(() => {
      throw new Error("InvalidStateError");
    });
    const restore = installBrowser({ window: { indexedDB: { deleteDatabase } } });
    try {
      await expect(clearOcrBrowserData()).resolves.toBeUndefined();
    } finally {
      restore();
    }
    expect(deleteDatabase).toHaveBeenCalledTimes(1);
  });
});

describe("recognizeImage", () => {
  it("reads the photo's words with the photo size and remembers the consent", async () => {
    setup({ natural: { width: 1200, height: 900 } });
    const worker = fakeWorker({ words: [WORD] });
    mockTesseract.createWorker.mockResolvedValue(worker);
    await expect(recognizeImage("blob:photo")).resolves.toEqual({
      tokens: [{ text: "5:30", conf: 0.87, box: { x: 10, y: 20, w: 50, h: 25 } }],
      width: 1200,
      height: 900,
    });
    expect(mockTesseract.createWorker).toHaveBeenCalledWith(["eng"]);
    expect(worker.recognize).toHaveBeenCalledWith("blob:photo", {}, { blocks: true });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(ocrDownloadAccepted()).toBe(true);
  });

  it("adds Arabic, works without a default export and survives a failed terminate", async () => {
    setup();
    mockTesseract.withDefault = false;
    const worker = fakeWorker({ blocks: null, terminateFails: true });
    mockTesseract.createWorker.mockResolvedValue(worker);
    await expect(recognizeImage("blob:photo", { arabic: true })).resolves.toMatchObject({
      tokens: [],
    });
    expect(mockTesseract.createWorker).toHaveBeenCalledWith(["eng", "ara"]);
  });

  it("reports a zero size when the photo cannot be decoded", async () => {
    setup();
    mockTesseract.createWorker.mockResolvedValue(fakeWorker());
    await expect(recognizeImage("blob:broken")).resolves.toEqual({
      tokens: [],
      width: 0,
      height: 0,
    });
  });

  it("reports a zero size where images cannot be decoded at all", async () => {
    setup({ noImage: true });
    mockTesseract.createWorker.mockResolvedValue(fakeWorker());
    await expect(recognizeImage("blob:photo")).resolves.toMatchObject({ width: 0, height: 0 });
  });

  it("still terminates the worker and keeps the consent unset when reading fails", async () => {
    setup({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
    });
    const worker = fakeWorker({ words: [WORD] });
    mockTesseract.createWorker.mockResolvedValue(worker);
    // Storage refuses the consent flag: the read still succeeds.
    await expect(recognizeImage("blob:photo")).resolves.toMatchObject({ width: 400 });
    expect(ocrDownloadAccepted()).toBe(false);
    worker.recognize.mockRejectedValueOnce(new Error("wasm crashed"));
    await expect(recognizeImage("blob:photo")).rejects.toThrow("wasm crashed");
    expect(worker.terminate).toHaveBeenCalledTimes(2);
  });
});

describe("recognizeEnhanced (LED boards)", () => {
  it("upscales a small dark board, binarises it and reads the canvas", async () => {
    const { canvases } = setup({ natural: { width: 400, height: 200 } });
    const worker = fakeWorker({ words: [WORD] });
    mockTesseract.createWorker.mockResolvedValue(worker);
    const result = await recognizeEnhanced("blob:board");
    // 1600 / 400 = ×4 (the cap).
    expect(result).toMatchObject({ width: 1600, height: 800 });
    expect(result?.tokens).toHaveLength(1);
    const [canvas] = canvases;
    expect(canvas).toMatchObject({ width: 1600, height: 800 });
    expect(canvas.ctx.imageSmoothingQuality).toBe("high");
    expect(canvas.ctx.putImageData).toHaveBeenCalledTimes(1);
    expect(worker.recognize).toHaveBeenCalledWith(canvas, {}, { blocks: true });
  });

  it("never downscales a large photo", async () => {
    setup({ natural: { width: 3200, height: 2400 } });
    mockTesseract.createWorker.mockResolvedValue(fakeWorker());
    await expect(recognizeEnhanced("blob:board", { arabic: true })).resolves.toMatchObject({
      width: 3200,
      height: 2400,
    });
  });

  it("skips a light paper sheet (the first read was already best)", async () => {
    setup({ background: 240 });
    await expect(recognizeEnhanced("blob:sheet")).resolves.toBeNull();
    expect(mockTesseract.createWorker).not.toHaveBeenCalled();
  });

  it("has nothing to add without a decodable photo or a DOM", async () => {
    setup();
    await expect(recognizeEnhanced("blob:broken")).resolves.toBeNull();
    env?.restore();
    setup({ noDocument: true });
    await expect(recognizeEnhanced("blob:board")).resolves.toBeNull();
  });

  it("fails clearly when the canvas has no 2D context", async () => {
    setup({ noContext: true });
    await expect(recognizeEnhanced("blob:board")).rejects.toThrow("Canvas 2D is not available");
  });
});

describe("readRegion (marked areas)", () => {
  it("reads every enhancement variant once and votes on the readings", async () => {
    const { canvases } = setup({ natural: { width: 800, height: 400 } });
    const worker = fakeWorker({
      texts: [
        { text: " 5:30 ", confidence: 80 },
        { text: "5:30", confidence: 70 },
        { text: "530", confidence: 60 },
        { text: "8:30", confidence: 40 },
        { text: "", confidence: 0 },
        { text: "5:30", confidence: 90 },
      ],
    });
    mockTesseract.createWorker.mockResolvedValue(worker);
    await expect(readRegion("blob:board", RECT)).resolves.toBe("5:30");
    expect(worker.setParameters).toHaveBeenCalledWith({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "0123456789:.",
    });
    expect(worker.recognize).toHaveBeenCalledTimes(6);
    // A 400 × 200 px area scaled to 64 px high → 128 px wide, padded by 16 px.
    const [crop, page] = canvases;
    expect(crop).toMatchObject({ width: 128, height: 64 });
    expect(page).toMatchObject({ width: 160, height: 96 });
    expect(crop.ctx.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      200,
      100,
      400,
      200,
      0,
      0,
      128,
      64,
    );
    expect(page.ctx.fillStyle).toBe("#ffffff");
  });

  it("keeps one reader across areas and releases it on leave", async () => {
    setup();
    const worker = fakeWorker({ terminateFails: true });
    mockTesseract.createWorker.mockResolvedValue(worker);
    await expect(readRegion("blob:board", RECT)).resolves.toBeNull();
    await readRegion("blob:board", RECT);
    expect(mockTesseract.createWorker).toHaveBeenCalledTimes(1);
    await expect(releaseRegionReader()).resolves.toBeUndefined();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    await readRegion("blob:board", RECT);
    expect(mockTesseract.createWorker).toHaveBeenCalledTimes(2);
  });

  it("starts a fresh reader after one failed to load", async () => {
    setup();
    mockTesseract.createWorker
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(fakeWorker());
    await expect(readRegion("blob:board", RECT)).rejects.toThrow("offline");
    await expect(readRegion("blob:board", RECT)).resolves.toBeNull();
    expect(mockTesseract.createWorker).toHaveBeenCalledTimes(2);
  });

  it("releases a reader that is still failing to load without throwing", async () => {
    setup();
    const loading = deferred<never>();
    mockTesseract.createWorker.mockReturnValueOnce(loading.promise);
    const reading = readRegion("blob:board", RECT).catch((e: Error) => e.message);
    for (let i = 0; i < 20 && mockTesseract.createWorker.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(mockTesseract.createWorker).toHaveBeenCalledTimes(1);
    const releasing = releaseRegionReader();
    loading.reject(new Error("offline"));
    await expect(releasing).resolves.toBeUndefined();
    await expect(reading).resolves.toBe("offline");
  });

  it("has nothing to read without a decodable photo or a DOM", async () => {
    setup();
    await expect(readRegion("blob:broken", RECT)).resolves.toBeNull();
    env?.restore();
    setup({ noDocument: true });
    await expect(readRegion("blob:board", RECT)).resolves.toBeNull();
    expect(mockTesseract.createWorker).not.toHaveBeenCalled();
  });
});
