import { installWebPlatformShims } from "@/lib/web-platform-shims";
import { usePlatform } from "@/test-support/platform";

const g = globalThis as Record<string, unknown>;

describe("installWebPlatformShims", () => {
  usePlatform({ OS: "web" });
  const original = Object.getOwnPropertyDescriptor(g, "window");
  const originalRule = g.CSSFontFaceRule;

  function installWindow(win: object) {
    Object.defineProperty(g, "window", { configurable: true, writable: true, value: win });
    installWebPlatformShims();
    return win as { localStorage: Storage; sessionStorage: Storage };
  }

  afterEach(() => {
    if (original) Object.defineProperty(g, "window", original);
    else delete g.window;
    g.CSSFontFaceRule = originalRule;
  });

  it("replaces a null localStorage (Safari with site data blocked)", () => {
    const { localStorage } = installWindow({ localStorage: null, sessionStorage: null });
    localStorage.setItem("a", "1");
    localStorage.setItem("b", "2");
    expect(localStorage.getItem("a")).toBe("1");
    expect(localStorage.getItem("missing")).toBeNull();
    // Not an entry, though it is a property of the object.
    expect(localStorage.getItem("setItem")).toBeNull();
    // AsyncStorage.getAllKeys() reads the keys this way.
    expect(Object.keys(localStorage)).toEqual(["a", "b"]);
    expect(localStorage.length).toBe(2);
    expect(localStorage.key(1)).toBe("b");
    expect(localStorage.key(5)).toBeNull();
    localStorage.removeItem("a");
    localStorage.clear();
    expect(localStorage.length).toBe(0);
  });

  it("replaces a localStorage that throws a SecurityError", () => {
    const win = Object.create({
      get localStorage() {
        throw new Error("SecurityError");
      },
    });
    const { localStorage } = installWindow(win);
    localStorage.setItem("a", "1");
    expect(localStorage.getItem("a")).toBe("1");
  });

  it("keeps working storage", () => {
    const storage = { getItem: () => null };
    const win = installWindow({ localStorage: storage, sessionStorage: storage });
    expect(win.localStorage).toBe(storage);
  });

  it("defines CSSFontFaceRule only when the browser lacks it", () => {
    delete g.CSSFontFaceRule;
    installWindow({ localStorage: {}, sessionStorage: {} });
    const shim = g.CSSFontFaceRule as new () => object;
    expect({} instanceof shim).toBe(false);
    installWebPlatformShims();
    expect(g.CSSFontFaceRule).toBe(shim);
  });
});
