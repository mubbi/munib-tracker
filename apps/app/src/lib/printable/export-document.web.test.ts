import { clearPrintableExports, exportPrintableDocument } from "./export-document.web";

type FakeFrame = {
  setAttribute: jest.Mock;
  style: Record<string, string>;
  contentDocument: { open: jest.Mock; write: jest.Mock; close: jest.Mock } | null;
  contentWindow: { focus: jest.Mock; print: jest.Mock } | null;
  remove: jest.Mock;
};

const g = globalThis as { document?: unknown };
let savedDocument: PropertyDescriptor | undefined;

function installDocument(options: { withWindow?: boolean } = {}) {
  const frame: FakeFrame = {
    setAttribute: jest.fn(),
    style: {},
    contentDocument: { open: jest.fn(), write: jest.fn(), close: jest.fn() },
    contentWindow: options.withWindow === false ? null : { focus: jest.fn(), print: jest.fn() },
    remove: jest.fn(),
  };
  const document = {
    createElement: jest.fn(() => frame),
    body: { appendChild: jest.fn() },
  };
  Object.defineProperty(g, "document", { configurable: true, value: document });
  return { frame, document };
}

beforeEach(() => {
  savedDocument = Object.getOwnPropertyDescriptor(g, "document");
});

afterEach(() => {
  if (savedDocument) Object.defineProperty(g, "document", savedDocument);
  else delete g.document;
  jest.useRealTimers();
});

describe("exportPrintableDocument (web)", () => {
  it("is unavailable without a DOM", async () => {
    delete g.document;
    await expect(exportPrintableDocument("<p>x</p>", "file", "Title")).resolves.toBe("unavailable");
  });

  it("writes the HTML into a hidden iframe, prints it, and removes the frame later", async () => {
    jest.useFakeTimers();
    const { frame, document } = installDocument();

    const result = exportPrintableDocument("<p>Statement</p>", "debts", "Statement", {
      mode: "share",
    });
    await jest.advanceTimersByTimeAsync(50);
    await expect(result).resolves.toBe("printed");

    expect(document.createElement).toHaveBeenCalledWith("iframe");
    expect(frame.setAttribute).toHaveBeenCalledWith("aria-hidden", "true");
    expect(frame.style).toEqual({ position: "fixed", width: "0", height: "0", border: "0" });
    expect(document.body.appendChild).toHaveBeenCalledWith(frame);
    expect(frame.contentDocument?.write).toHaveBeenCalledWith("<p>Statement</p>");
    expect(frame.contentDocument?.close).toHaveBeenCalled();
    expect(frame.contentWindow?.focus).toHaveBeenCalled();
    expect(frame.contentWindow?.print).toHaveBeenCalled();
    expect(frame.remove).not.toHaveBeenCalled();

    jest.advanceTimersByTime(60_000);
    expect(frame.remove).toHaveBeenCalledTimes(1);
  });

  it("removes the frame and reports unavailable when it has no window", async () => {
    const { frame } = installDocument({ withWindow: false });
    await expect(exportPrintableDocument("<p>x</p>", "file", "Title")).resolves.toBe("unavailable");
    expect(frame.remove).toHaveBeenCalledTimes(1);
    expect(frame.contentDocument?.write).not.toHaveBeenCalled();
  });
});

describe("clearPrintableExports (web)", () => {
  it("resolves without touching anything", async () => {
    const { document } = installDocument();
    await expect(clearPrintableExports()).resolves.toBeUndefined();
    expect(document.createElement).not.toHaveBeenCalled();
  });
});
