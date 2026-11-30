type WebFileStore = typeof import("./vault-file-store.web");

/** What the fake IndexedDB should do next. */
interface FakeIdbControl {
  /** Fail the next `open()` (with this error, or a null `request.error`). */
  failOpen: Error | null | false;
  /** Fail the next object-store request with a null `request.error`. */
  failRequest: boolean;
  /** Object stores that already exist when the database is opened. */
  existingStores: string[];
  created: string[];
  data: Map<unknown, unknown>;
}

/** Minimal async IndexedDB: one database, any number of key/value object stores. */
function installFakeIndexedDb(): FakeIdbControl {
  const control: FakeIdbControl = {
    failOpen: false,
    failRequest: false,
    existingStores: [],
    created: [],
    data: new Map(),
  };

  type Req = {
    result?: unknown;
    error: Error | null;
    onsuccess?: () => void;
    onerror?: () => void;
    onupgradeneeded?: () => void;
  };

  const settle = (request: Req, run: () => unknown) => {
    setTimeout(() => {
      if (control.failRequest) {
        control.failRequest = false;
        request.error = null;
        request.onerror?.();
        return;
      }
      request.result = run();
      request.onsuccess?.();
    }, 0);
    return request;
  };

  const store = {
    put: (value: unknown, key: unknown) =>
      settle({ error: null }, () => control.data.set(key, value)),
    get: (key: unknown) => settle({ error: null }, () => control.data.get(key)),
    delete: (key: unknown) => settle({ error: null }, () => control.data.delete(key)),
    getAllKeys: () => settle({ error: null }, () => [...control.data.keys()]),
    clear: () => settle({ error: null }, () => control.data.clear()),
  };

  const stores = new Set<string>();
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      stores.add(name);
      control.created.push(name);
    },
    transaction: () => ({ objectStore: () => store }),
  };

  const indexedDB = {
    open: () => {
      const request: Req = { error: null };
      setTimeout(() => {
        if (control.failOpen !== false) {
          request.error = control.failOpen;
          control.failOpen = false;
          request.onerror?.();
          return;
        }
        for (const name of control.existingStores) stores.add(name);
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", { value: indexedDB, configurable: true });
  return control;
}

function removeIndexedDb(): void {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
}

/** A fresh copy of the store (its database handle is module state). */
function loadStore(): WebFileStore {
  let loaded: WebFileStore | undefined;
  jest.isolateModules(() => {
    loaded = require("./vault-file-store.web") as WebFileStore;
  });
  return loaded as WebFileStore;
}

const bytes = (...values: number[]) => Uint8Array.from(values);

describe("web vault file store", () => {
  afterEach(removeIndexedDb);

  describe("without IndexedDB", () => {
    it("rejects reads and writes", async () => {
      removeIndexedDb();
      const store = loadStore();
      await expect(store.putFile("a", bytes(1))).rejects.toThrow("indexeddb-unavailable");
      await expect(store.getFile("a")).rejects.toThrow("indexeddb-unavailable");
    });

    it("treats a wipe as a no-op", async () => {
      removeIndexedDb();
      await expect(loadStore().wipeFiles()).resolves.toBeUndefined();
    });
  });

  describe("with IndexedDB", () => {
    let idb: FakeIdbControl;
    let store: WebFileStore;

    beforeEach(() => {
      idb = installFakeIndexedDb();
      store = loadStore();
    });

    it("creates the object store on first open and round-trips bytes", async () => {
      await store.putFile("photo-1", bytes(1, 2, 3));
      expect(idb.created).toEqual(["files"]);
      await expect(store.getFile("photo-1")).resolves.toEqual(bytes(1, 2, 3));
    });

    it("does not recreate an object store that already exists", async () => {
      idb.existingStores = ["files"];
      await store.putFile("photo-1", bytes(1));
      expect(idb.created).toEqual([]);
    });

    it("reuses one database connection", async () => {
      const open = jest.spyOn(globalThis.indexedDB, "open");
      await store.putFile("a", bytes(1));
      await store.putFile("b", bytes(2));
      expect(open).toHaveBeenCalledTimes(1);
    });

    it("returns null for a missing file or a value that isn't bytes", async () => {
      await expect(store.getFile("missing")).resolves.toBeNull();
      idb.data.set("odd", "text");
      await expect(store.getFile("odd")).resolves.toBeNull();
    });

    it("deletes, lists and wipes files", async () => {
      await store.putFile("a", bytes(1));
      await store.putFile("b", bytes(2));
      idb.data.set(42, bytes(0));
      expect(await store.listFiles()).toEqual(["a", "b"]);

      await store.deleteFile("a");
      expect(await store.listFiles()).toEqual(["b"]);

      await store.wipeFiles();
      expect(idb.data.size).toBe(0);
    });

    it("refuses names that aren't app-generated ids", async () => {
      await expect(store.putFile("../x", bytes(1))).rejects.toThrow("vault-file-name");
      await expect(store.getFile("")).rejects.toThrow("vault-file-name");
      await expect(store.deleteFile("a/b")).rejects.toThrow("vault-file-name");
    });

    it("retries opening after a failed open", async () => {
      idb.failOpen = new Error("blocked");
      await expect(store.putFile("a", bytes(1))).rejects.toThrow("blocked");
      await store.putFile("a", bytes(1));
      await expect(store.getFile("a")).resolves.toEqual(bytes(1));
    });

    it("reports a failed request without an error as an IndexedDB error", async () => {
      idb.failOpen = null;
      await expect(store.listFiles()).rejects.toThrow("indexeddb");
      idb.failRequest = true;
      await expect(store.listFiles()).rejects.toThrow("indexeddb");
    });
  });
});
