import type { AppLocale } from "@munib-tracker/shared/types";

import * as rtl from "@/lib/i18n/rtl";

type I18nModule = typeof import("./index");
type I18next = I18nModule["default"];

/** `i18next` ships CJS with or without a `default` export depending on the resolver. */
function requireI18next(): I18next {
  const loaded = require("i18next") as I18next & { default?: I18next };
  return loaded.default ?? loaded;
}

/**
 * A fresh copy of the module (its own i18next instance and loaded-locale set).
 * `before` runs inside the same registry first, e.g. to pre-initialize i18next.
 */
function loadFresh(before?: () => void): { mod: I18nModule; i18next: I18next } {
  let mod: I18nModule | undefined;
  let i18next: I18next | undefined;
  jest.isolateModules(() => {
    before?.();
    mod = require("./index") as I18nModule;
    i18next = requireI18next();
  });
  if (!mod || !i18next) throw new Error("i18n module failed to load");
  return { mod, i18next };
}

const originalNodeEnv = process.env.NODE_ENV;

beforeEach(() => {
  jest.spyOn(rtl, "applyRtlForLocale").mockResolvedValue(false);
  jest.spyOn(rtl, "willRequireNativeReloadForLocale").mockReturnValue(false);
});

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
  jest.restoreAllMocks();
});

describe("locale catalogs outside Jest", () => {
  it("loads every translated catalog through the code-split loaders", async () => {
    const { mod, i18next } = loadFresh();
    const locales = mod.getSupportedLocales().filter((code): code is AppLocale => code !== "en");
    process.env.NODE_ENV = "production";
    for (const code of locales) {
      await mod.changeAppLocale(code);
      expect(i18next.language).toBe(code);
      expect(i18next.hasResourceBundle(code, "translation")).toBe(true);
    }
    expect(locales.length).toBeGreaterThanOrEqual(23);
  });
});

describe("module start-up", () => {
  it("leaves an already initialized i18next instance alone", async () => {
    const { i18next } = loadFresh(() => {
      void requireI18next().init({
        lng: "fr",
        resources: { fr: { translation: { hello: "Bonjour" } } },
      });
    });
    expect(i18next.language).toBe("fr");
    expect(i18next.t("hello")).toBe("Bonjour");
  });
});
