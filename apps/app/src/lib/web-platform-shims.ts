import { Platform } from "react-native";

import { attemptSync } from "@/lib/attempt";

/**
 * Web only: fills browser APIs our dependencies use without checking, so a
 * browser that lacks them degrades instead of crashing. Installed early in app
 * startup (see `index.js`), before anything reads storage or fonts.
 */

/**
 * In-memory `Storage`. Entries are own enumerable properties and the methods sit
 * on the prototype, as in a real `Storage`: AsyncStorage lists its keys with
 * `Object.keys(localStorage)`.
 */
class MemoryStorage {
  [key: string]: unknown;

  get length(): number {
    return Object.keys(this).length;
  }
  key(index: number): string | null {
    return Object.keys(this)[index] ?? null;
  }
  getItem(key: string): string | null {
    return Object.hasOwn(this, key) ? (this[key] as string) : null;
  }
  setItem(key: string, value: string): void {
    this[key] = String(value);
  }
  removeItem(key: string): void {
    delete this[key];
  }
  clear(): void {
    for (const key of Object.keys(this)) delete this[key];
  }
}

/**
 * Safari hands out `null` for `window.localStorage` (other browsers throw a
 * SecurityError) when site data is blocked, and every AsyncStorage call then
 * fails. The session runs on memory instead; nothing survives a reload, which
 * is what blocking site data asks for.
 */
function installStorageFallback(name: "localStorage" | "sessionStorage"): void {
  const usable = attemptSync(() => window[name] != null);
  if (usable.ok && usable.value) return;
  attemptSync(() =>
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      value: new MemoryStorage(),
    }),
  );
}

/**
 * `expo-font` runs `rule instanceof CSSFontFaceRule` during render; crawlers and
 * some embedded browsers have no such global, which took the whole screen down.
 * No rule is an instance of the stand-in, so fonts simply read as "not loaded".
 */
function installFontFaceRuleFallback(): void {
  const scope = globalThis as { CSSFontFaceRule?: unknown };
  if (typeof scope.CSSFontFaceRule === "undefined") {
    scope.CSSFontFaceRule = class CSSFontFaceRule {};
  }
}

export function installWebPlatformShims(): void {
  // Static export renders on Node, where there is no window to patch.
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  installStorageFallback("localStorage");
  installStorageFallback("sessionStorage");
  installFontFaceRuleFallback();
}

installWebPlatformShims();
