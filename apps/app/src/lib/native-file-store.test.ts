import { loadOnPlatform } from "@/test-support/platform";

/**
 * A small controllable `expo-file-system` (the global setup mock creates a new
 * `jest.fn` per instance, so per-test behaviour can't be injected there).
 */
jest.mock("expo-file-system", () => {
  const state = {
    files: new Map<string, number | undefined>(),
    directories: new Set<string>(),
    listings: new Map<string, unknown[]>(),
    calls: [] as string[],
    document: (): { uri: string } => ({ uri: "file:///document" }),
    cache: (): { uri: string } => ({ uri: "file:///cache/" }),
  };

  class Directory {
    readonly uri: string;
    constructor(path: string) {
      this.uri = path;
    }
    get name() {
      return this.uri.replace(/\/+$/, "").split("/").pop() ?? "";
    }
    get exists() {
      return state.directories.has(this.uri);
    }
    create(options: unknown) {
      state.calls.push(`mkdir ${this.uri} ${JSON.stringify(options)}`);
      state.directories.add(this.uri);
    }
    delete() {
      state.calls.push(`rmdir ${this.uri}`);
    }
    list() {
      return state.listings.get(this.uri) ?? [];
    }
  }

  class File {
    readonly uri: string;
    constructor(path: string) {
      this.uri = path;
    }
    get name() {
      return this.uri.split("/").pop() ?? "";
    }
    get size() {
      return state.files.get(this.uri);
    }
    info() {
      return state.files.has(this.uri)
        ? { exists: true, size: state.files.get(this.uri) }
        : { exists: false };
    }
    delete() {
      state.calls.push(`rm ${this.uri}`);
    }
    async move(to: File) {
      state.calls.push(`mv ${this.uri} ${to.uri}`);
    }
    static downloadFileAsync = jest.fn(async (_url: string, destination: File) => destination);
  }

  return {
    __esModule: true,
    __state: state,
    File,
    Directory,
    Paths: {
      get document() {
        return state.document();
      },
      get cache() {
        return state.cache();
      },
      info: (uri: string) =>
        state.directories.has(uri)
          ? { exists: true, isDirectory: true }
          : state.files.has(uri)
            ? { exists: true, isDirectory: false }
            : { exists: false, isDirectory: null },
    },
  };
});

type FsModule = typeof import("expo-file-system") & {
  __state: {
    files: Map<string, number | undefined>;
    directories: Set<string>;
    listings: Map<string, unknown[]>;
    calls: string[];
    document: () => { uri: string };
    cache: () => { uri: string };
  };
};
type Store = typeof import("./native-file-store");

/** A fresh copy of the store (its base directories are memoised) plus its fs mock. */
function load(): { store: Store; fs: FsModule } {
  return loadOnPlatform({ OS: "ios" }, () => ({
    store: require("./native-file-store") as Store,
    fs: require("expo-file-system") as FsModule,
  }));
}

describe("base directories", () => {
  it("adds the trailing slash and memoises the documents directory", () => {
    const { store, fs } = load();
    const read = jest.fn(() => ({ uri: "file:///document" }));
    fs.__state.document = read;
    expect(store.documentDirectoryUri()).toBe("file:///document/");
    expect(store.documentDirectoryUri()).toBe("file:///document/");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps an existing trailing slash on the cache directory and memoises it", () => {
    const { store, fs } = load();
    const read = jest.fn(() => ({ uri: "file:///cache/" }));
    fs.__state.cache = read;
    expect(store.cacheDirectoryUri()).toBe("file:///cache/");
    expect(store.cacheDirectoryUri()).toBe("file:///cache/");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("is null on web", () => {
    // `Platform.OS` is read on the first call, so call while the web platform is set.
    const uris = loadOnPlatform({ OS: "web" }, () => {
      const store = require("./native-file-store") as Store;
      return [store.documentDirectoryUri(), store.cacheDirectoryUri()];
    });
    expect(uris).toEqual([null, null]);
  });

  it("is null when the native constant is empty or unreadable", () => {
    const { store, fs } = load();
    fs.__state.document = () => ({ uri: "" });
    fs.__state.cache = () => {
      throw new Error("no native module");
    };
    expect(store.documentDirectoryUri()).toBeNull();
    expect(store.cacheDirectoryUri()).toBeNull();
  });
});

describe("files and directories", () => {
  let store: Store;
  let fs: FsModule;

  beforeEach(() => {
    ({ store, fs } = load());
  });

  it("reports file info", () => {
    fs.__state.files.set("file:///a.mp3", 42);
    expect(store.fileInfo("file:///a.mp3")).toEqual({ exists: true, size: 42 });
    expect(store.fileInfo("file:///missing")).toEqual({ exists: false, size: undefined });
  });

  it("creates a missing directory once", () => {
    expect(store.directoryExists("file:///d/")).toBe(false);
    store.ensureDirectory("file:///d/");
    store.ensureDirectory("file:///d/");
    expect(store.directoryExists("file:///d/")).toBe(true);
    expect(fs.__state.calls).toEqual([
      `mkdir file:///d/ ${JSON.stringify({ intermediates: true, idempotent: true })}`,
    ]);
  });

  it("lists entries with their size and kind", () => {
    fs.__state.files.set("file:///d/a.json", 10);
    fs.__state.listings.set("file:///d/", [
      new fs.File("file:///d/a.json"),
      new fs.File("file:///d/b.json"),
      new fs.Directory("file:///d/sub/"),
    ]);
    expect(store.listDirectory("file:///d/")).toEqual([
      { name: "a.json", uri: "file:///d/a.json", size: 10, isDirectory: false },
      { name: "b.json", uri: "file:///d/b.json", size: null, isDirectory: false },
      { name: "sub", uri: "file:///d/sub/", size: null, isDirectory: true },
    ]);
  });

  it("deletes files and directory trees, ignoring missing paths", () => {
    fs.__state.files.set("file:///a.mp3", 1);
    fs.__state.directories.add("file:///d/");
    store.deletePath("file:///a.mp3");
    store.deletePath("file:///d/");
    store.deletePath("file:///nothing");
    expect(fs.__state.calls).toEqual(["rm file:///a.mp3", "rmdir file:///d/"]);
  });

  it("moves a file", async () => {
    await store.moveFile("file:///tmp/a", "file:///doc/a");
    expect(fs.__state.calls).toEqual(["mv file:///tmp/a file:///doc/a"]);
  });
});

describe("httpStatusFromDownloadError", () => {
  it.each([
    [new Error("response has status: 404"), 404],
    [new Error("response has status 503"), 503],
    [new Error("server returned HTTP 429"), 429],
    ["HTTP 500", 500],
    [new Error("The Internet connection appears to be offline."), undefined],
    [null, undefined],
  ])("reads %p", (error, expected) => {
    const { store } = load();
    expect(store.httpStatusFromDownloadError(error)).toBe(expected);
  });
});

describe("downloadToUri", () => {
  it("downloads over an existing file and resolves 200", async () => {
    const { store, fs } = load();
    await expect(store.downloadToUri("https://cdn.example/a", "file:///a")).resolves.toEqual({
      uri: "file:///a",
      status: 200,
    });
    expect(fs.File.downloadFileAsync).toHaveBeenCalledWith(
      "https://cdn.example/a",
      expect.objectContaining({ uri: "file:///a" }),
      { idempotent: true },
    );
  });

  it("passes request headers", async () => {
    const { store, fs } = load();
    await store.downloadToUri("https://cdn.example/a", "file:///a", { Authorization: "Bearer t" });
    expect(fs.File.downloadFileAsync).toHaveBeenCalledWith(
      "https://cdn.example/a",
      expect.anything(),
      { idempotent: true, headers: { Authorization: "Bearer t" } },
    );
  });

  it("resolves an HTTP error status instead of rejecting", async () => {
    const { store, fs } = load();
    jest
      .mocked(fs.File.downloadFileAsync)
      .mockRejectedValueOnce(new Error("response has status: 404"));
    await expect(store.downloadToUri("https://cdn.example/a", "file:///a")).resolves.toEqual({
      uri: "file:///a",
      status: 404,
    });
  });

  it("rejects on a network failure", async () => {
    const { store, fs } = load();
    const offline = new Error("offline");
    jest.mocked(fs.File.downloadFileAsync).mockRejectedValueOnce(offline);
    await expect(store.downloadToUri("https://cdn.example/a", "file:///a")).rejects.toBe(offline);
  });
});
