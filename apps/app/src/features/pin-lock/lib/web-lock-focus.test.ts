import { renderHook } from "@testing-library/react-native";
import type { RefObject } from "react";
import type { ViewInstance } from "react-native";

import { inertOutside, useWebLockFocus } from "@/features/pin-lock/lib/web-lock-focus";
import { usePlatformSwitch } from "@/test-support/platform";

/**
 * Minimal DOM stand-in (the native Jest preset has no `document`): just the
 * tree walk, attributes, `contains`, `querySelector` and focus the hook uses.
 */
class FakeElement {
  parentElement: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  focusable = false;
  readonly focus = jest.fn();
  blur: (() => void) | undefined = jest.fn();

  constructor(readonly tagName: string) {}

  append(...kids: FakeElement[]): this {
    for (const kid of kids) {
      kid.parentElement = this;
      this.children.push(kid);
    }
    return this;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  contains(other: FakeElement | null): boolean {
    for (let node = other; node; node = node.parentElement) if (node === this) return true;
    return false;
  }

  querySelector(_selector: string): FakeElement | null {
    for (const child of this.children) {
      if (child.focusable) return child;
      const found = child.querySelector(_selector);
      if (found) return found;
    }
    return null;
  }
}

const el = (tag: string) => new FakeElement(tag);
const inert = (node: FakeElement) => node.hasAttribute("inert");

type Page = {
  html: FakeElement;
  head: FakeElement;
  body: FakeElement;
  script: FakeElement;
  style: FakeElement;
  header: FakeElement;
  portal: FakeElement;
  preInert: FakeElement;
  sibling: FakeElement;
  lock: FakeElement;
  key: FakeElement;
};

/** html > head + body > (script, style, app > (header, wrap > (sibling, lock > key)), portal, preInert) */
function buildPage(): Page {
  const key = Object.assign(el("BUTTON"), { focusable: true });
  const lock = el("DIV").append(el("SPAN"), key);
  const sibling = el("DIV");
  const wrap = el("DIV").append(sibling, lock);
  const header = el("HEADER");
  const app = el("DIV").append(header, wrap);
  const script = el("SCRIPT");
  const style = el("STYLE");
  const portal = el("DIV");
  const preInert = el("DIV");
  preInert.setAttribute("inert", "");
  const body = el("BODY").append(script, style, app, portal, preInert);
  const head = el("HEAD");
  const html = el("HTML").append(head, body);
  return { html, head, body, script, style, header, portal, preInert, sibling, lock, key };
}

type FakeDocument = { body: FakeElement; activeElement: FakeElement | null };

const g = globalThis as Record<string, unknown>;

function installDocument(doc: FakeDocument): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: doc,
  });
  return () => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete g.document;
  };
}

const refTo = (node: unknown) => ({ current: node }) as RefObject<ViewInstance | null>;

describe("inertOutside", () => {
  let restoreDocument: () => void = () => {};
  afterEach(() => restoreDocument());

  it("makes every sibling up to <body> inert, skipping scripts, styles and already-inert nodes, and undoes only its own", () => {
    const page = buildPage();
    restoreDocument = installDocument({ body: page.body, activeElement: null });

    const undo = inertOutside(page.lock as unknown as HTMLElement);

    expect(inert(page.sibling)).toBe(true);
    expect(inert(page.header)).toBe(true);
    expect(inert(page.portal)).toBe(true);
    expect(inert(page.preInert)).toBe(true);
    expect(inert(page.lock)).toBe(false);
    expect(inert(page.script)).toBe(false);
    expect(inert(page.style)).toBe(false);
    // Stops at <body>: nothing beside it is touched.
    expect(inert(page.head)).toBe(false);

    undo();
    expect(inert(page.sibling)).toBe(false);
    expect(inert(page.header)).toBe(false);
    expect(inert(page.portal)).toBe(false);
    // Was inert before the lock: left as it was.
    expect(inert(page.preInert)).toBe(true);
  });

  it("walks a detached tree to its root", () => {
    const node = el("DIV");
    const other = el("DIV");
    el("SECTION").append(other, node);
    restoreDocument = installDocument({ body: el("BODY"), activeElement: null });

    const undo = inertOutside(node as unknown as HTMLElement);
    expect(inert(other)).toBe(true);
    undo();
    expect(inert(other)).toBe(false);
  });

  it("changes nothing for a node without a parent", () => {
    const node = el("DIV");
    restoreDocument = installDocument({ body: el("BODY"), activeElement: null });
    const undo = inertOutside(node as unknown as HTMLElement);
    expect(() => undo()).not.toThrow();
  });
});

describe("useWebLockFocus", () => {
  const onPlatform = usePlatformSwitch();
  let restoreDocument: () => void = () => {};
  afterEach(() => restoreDocument());

  it("on web, inerts the page, blurs focus outside the lock and focuses the first key; undone when inactive", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    const outsideFocus = el("INPUT");
    page.header.append(outsideFocus);
    restoreDocument = installDocument({ body: page.body, activeElement: outsideFocus });
    const ref = refTo(page.lock);

    const { rerender } = await renderHook(
      ({ active }: { active: boolean }) => useWebLockFocus(ref, active),
      { initialProps: { active: true } },
    );

    expect(inert(page.header)).toBe(true);
    expect(outsideFocus.blur).toHaveBeenCalledTimes(1);
    expect(page.key.focus).toHaveBeenCalledTimes(1);

    await rerender({ active: false });
    expect(inert(page.header)).toBe(false);
  });

  it("keeps focus that is already inside the lock", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    restoreDocument = installDocument({ body: page.body, activeElement: page.key });

    await renderHook(() => useWebLockFocus(refTo(page.lock), true));

    expect(page.key.blur).not.toHaveBeenCalled();
    expect(page.key.focus).toHaveBeenCalledTimes(1);
  });

  it("copes with no focused element, an element without blur, and a lock without keys", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    page.key.focusable = false;
    restoreDocument = installDocument({ body: page.body, activeElement: null });

    const { unmount } = await renderHook(() => useWebLockFocus(refTo(page.lock), true));
    expect(inert(page.header)).toBe(true);
    expect(page.key.focus).not.toHaveBeenCalled();
    await unmount();
    expect(inert(page.header)).toBe(false);

    const noBlur = el("INPUT");
    noBlur.blur = undefined;
    page.header.append(noBlur);
    restoreDocument();
    restoreDocument = installDocument({ body: page.body, activeElement: noBlur });
    await renderHook(() => useWebLockFocus(refTo(page.lock), true));
    expect(inert(page.header)).toBe(true);
  });

  it("does nothing while inactive", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    restoreDocument = installDocument({ body: page.body, activeElement: null });
    await renderHook(() => useWebLockFocus(refTo(page.lock), false));
    expect(inert(page.header)).toBe(false);
    expect(page.key.focus).not.toHaveBeenCalled();
  });

  it("does nothing without a mounted DOM node", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    restoreDocument = installDocument({ body: page.body, activeElement: null });

    await renderHook(() => useWebLockFocus(refTo(null), true));
    // A native-style view instance (no `querySelector`).
    await renderHook(() => useWebLockFocus(refTo({ setNativeProps: jest.fn() }), true));

    expect(inert(page.header)).toBe(false);
  });

  it("does nothing on web without a document", async () => {
    onPlatform({ OS: "web" });
    const page = buildPage();
    expect(typeof g.document).toBe("undefined");
    await renderHook(() => useWebLockFocus(refTo(page.lock), true));
    expect(page.key.focus).not.toHaveBeenCalled();
  });

  it("does nothing on native", async () => {
    onPlatform({ OS: "ios" });
    const page = buildPage();
    restoreDocument = installDocument({ body: page.body, activeElement: null });
    await renderHook(() => useWebLockFocus(refTo(page.lock), true));
    expect(inert(page.header)).toBe(false);
    expect(page.key.focus).not.toHaveBeenCalled();
  });
});
