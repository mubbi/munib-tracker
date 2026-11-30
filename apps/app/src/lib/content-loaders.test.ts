import {
  __setContentLoaderCachesForTests,
  getDuaByIdFrom,
  getDuroodByIdFrom,
  getZikrByIdFrom,
  loadDuaItems,
  loadDuroodItems,
  loadNamesOfAllah,
  loadZikrItems,
} from "@/lib/content-loaders";

type Mod = typeof import("@/lib/content-loaders");

function fresh(): Mod {
  let mod!: Mod;
  jest.isolateModules(() => {
    mod = require("@/lib/content-loaders") as Mod;
  });
  return mod;
}

describe("content loaders", () => {
  it("returns the warm caches seeded by jest.setup", async () => {
    const names = await loadNamesOfAllah();
    expect(names.length).toBe(99);
    expect(await loadNamesOfAllah()).toBe(names);
    expect((await loadDuaItems()).length).toBeGreaterThan(0);
    expect((await loadZikrItems()).length).toBeGreaterThan(0);
    expect((await loadDuroodItems()).length).toBeGreaterThan(0);
  });

  it("only overrides the corpora that are passed", async () => {
    const mod = fresh();
    const duas = [{ id: "d1" }] as never;
    mod.__setContentLoaderCachesForTests({ duas });
    await expect(mod.loadDuaItems()).resolves.toBe(duas);
    const zikr = [{ id: "z1" }] as never;
    const duroods = [{ id: "r1" }] as never;
    const names = [{ id: 1 }] as never;
    mod.__setContentLoaderCachesForTests({ zikr, duroods, names });
    await expect(mod.loadZikrItems()).resolves.toBe(zikr);
    await expect(mod.loadDuroodItems()).resolves.toBe(duroods);
    await expect(mod.loadNamesOfAllah()).resolves.toBe(names);
    await expect(mod.loadDuaItems()).resolves.toBe(duas);
    mod.__setContentLoaderCachesForTests({});
    await expect(mod.loadDuaItems()).resolves.toBe(duas);
  });

  it("loads each corpus on first use, caches it, and exposes it through peek()", async () => {
    const names = [{ id: 1 }];
    const duas = [{ id: "d" }];
    const zikr = [{ id: "z" }];
    const duroods = [{ id: "r" }];
    const zikrHadith = { z: { hadith: "zh" } };
    const duroodHadith = { r: { hadith: "rh" } };
    let mod!: Mod;
    jest.isolateModules(() => {
      jest.doMock("@munib-tracker/shared/content/names", () => ({ NAMES_OF_ALLAH: names }));
      jest.doMock("@munib-tracker/shared/content/duas", () => ({ DUA_ITEMS: duas }));
      jest.doMock("@munib-tracker/shared/content/zikr", () => ({ ZIKR_ITEMS: zikr }));
      jest.doMock("@munib-tracker/shared/content/duroods", () => ({ DUROOD_ITEMS: duroods }));
      // A JSON module with a default export, and one exposed as a bare namespace.
      jest.doMock("@/assets/data/hadith/zikr-sources.json", () => ({
        __esModule: true,
        default: zikrHadith,
      }));
      jest.doMock("@/assets/data/hadith/durood-sources.json", () => ({
        __esModule: true,
        ...duroodHadith,
      }));
      mod = jest.requireActual("@/lib/content-loaders") as Mod;
    });

    expect(mod.DUA_CORPUS.peek()).toBeUndefined();
    expect(mod.DUROOD_CORPUS.peek()).toBeUndefined();
    expect(mod.NAMES_CORPUS.peek()).toBeUndefined();

    await expect(mod.loadNamesOfAllah()).resolves.toBe(names);
    await expect(mod.loadDuaItems()).resolves.toBe(duas);
    await expect(mod.loadZikrItems()).resolves.toBe(zikr);
    await expect(mod.loadDuroodItems()).resolves.toBe(duroods);
    const zikrSources = await mod.loadZikrHadith();
    expect(zikrSources).toBe(zikrHadith);
    await expect(mod.loadZikrHadith()).resolves.toBe(zikrSources);
    const duroodSources = await mod.loadDuroodHadith();
    expect(duroodSources).toMatchObject(duroodHadith);
    await expect(mod.loadDuroodHadith()).resolves.toBe(duroodSources);

    expect(mod.DUA_CORPUS.peek()).toBe(duas);
    expect(mod.DUROOD_CORPUS.peek()).toBe(duroods);
    expect(mod.NAMES_CORPUS.peek()).toBe(names);
  });

  it("reads the zikr sources namespace and the durood sources default export", async () => {
    let mod!: Mod;
    jest.resetModules();
    jest.isolateModules(() => {
      jest.doMock("@/assets/data/hadith/zikr-sources.json", () => ({ __esModule: true, z: 1 }));
      jest.doMock("@/assets/data/hadith/durood-sources.json", () => ({
        __esModule: true,
        default: { r: 2 },
      }));
      mod = jest.requireActual("@/lib/content-loaders") as Mod;
    });
    await expect(mod.loadZikrHadith()).resolves.toMatchObject({ z: 1 });
    await expect(mod.loadDuroodHadith()).resolves.toEqual({ r: 2 });
  });

  it("returns hadith sources seeded for tests without importing them", async () => {
    let mod!: Mod;
    jest.isolateModules(() => {
      mod = jest.requireActual("@/lib/content-loaders") as Mod;
    });
    const zikrHadith = { a: {} } as never;
    const duroodHadith = { b: {} } as never;
    mod.__setContentLoaderCachesForTests({ zikrHadith, duroodHadith });
    await expect(mod.loadZikrHadith()).resolves.toBe(zikrHadith);
    await expect(mod.loadDuroodHadith()).resolves.toBe(duroodHadith);
  });

  it("finds items by id", () => {
    const items = [{ id: "a" }, { id: "b" }] as never[];
    expect(getDuaByIdFrom(items, "b")).toEqual({ id: "b" });
    expect(getZikrByIdFrom(items, "a")).toEqual({ id: "a" });
    expect(getDuroodByIdFrom(items, "c")).toBeUndefined();
    expect(typeof __setContentLoaderCachesForTests).toBe("function");
  });
});
