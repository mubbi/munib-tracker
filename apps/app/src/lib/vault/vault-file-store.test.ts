import { deleteFile, getFile, listFiles, putFile, wipeFiles } from "./vault-file-store";

/**
 * In-memory class-based `expo-file-system`: entries are keyed by URI; a
 * directory "exists" once created, a file once created or written.
 */
const mockFs = {
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array | null>(),
};

jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts
      .map((p) => (typeof p === "string" ? p : (p as { uri: string }).uri))
      .reduce((acc, part) => (acc ? `${acc.replace(/\/+$/, "")}/${part}` : part), "");

  class MockFile {
    readonly uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split("/").pop() ?? "";
    }
    get exists() {
      return mockFs.files.has(this.uri);
    }
    create() {
      mockFs.files.set(this.uri, null);
    }
    write(bytes: Uint8Array) {
      mockFs.files.set(this.uri, new Uint8Array(bytes));
    }
    async bytes() {
      return mockFs.files.get(this.uri) ?? new Uint8Array();
    }
    delete() {
      mockFs.files.delete(this.uri);
    }
  }

  class MockDirectory {
    readonly uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockFs.dirs.has(this.uri);
    }
    create() {
      mockFs.dirs.add(this.uri);
    }
    delete() {
      mockFs.dirs.delete(this.uri);
      for (const uri of [...mockFs.files.keys()]) {
        if (uri.startsWith(`${this.uri}/`)) mockFs.files.delete(uri);
      }
    }
    list() {
      const children: unknown[] = [];
      for (const uri of mockFs.files.keys()) {
        if (uri.startsWith(`${this.uri}/`)) children.push(new MockFile(uri));
      }
      for (const uri of mockFs.dirs) {
        if (uri.startsWith(`${this.uri}/`)) children.push(new MockDirectory(uri));
      }
      return children;
    }
  }

  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: { document: { uri: "file:///doc" } },
  };
});

const DIR = "file:///doc/vault-files";
const bytes = (...values: number[]) => Uint8Array.from(values);

describe("native vault file store", () => {
  beforeEach(() => {
    mockFs.dirs.clear();
    mockFs.files.clear();
  });

  it("creates the folder on first write and reads the bytes back", async () => {
    await putFile("photo-1", bytes(1, 2, 3));
    expect(mockFs.dirs.has(DIR)).toBe(true);
    expect(mockFs.files.get(`${DIR}/photo-1.bin`)).toEqual(bytes(1, 2, 3));
    await expect(getFile("photo-1")).resolves.toEqual(bytes(1, 2, 3));
  });

  it("overwrites an existing file in an existing folder", async () => {
    await putFile("photo-1", bytes(1));
    await putFile("photo-1", bytes(9, 9));
    await expect(getFile("photo-1")).resolves.toEqual(bytes(9, 9));
  });

  it("returns null for a file that isn't stored", async () => {
    await expect(getFile("missing")).resolves.toBeNull();
  });

  it("refuses names that aren't app-generated ids", async () => {
    await expect(putFile("../escape", bytes(1))).rejects.toThrow("vault-file-name");
    await expect(getFile("a b")).rejects.toThrow("vault-file-name");
    await expect(deleteFile("x".repeat(81))).rejects.toThrow("vault-file-name");
  });

  it("deletes a stored file and ignores a missing one", async () => {
    await putFile("photo-1", bytes(1));
    await deleteFile("photo-1");
    await expect(getFile("photo-1")).resolves.toBeNull();
    await expect(deleteFile("photo-1")).resolves.toBeUndefined();
  });

  it("lists only sealed .bin files", async () => {
    expect(await listFiles()).toEqual([]);
    await putFile("photo-1", bytes(1));
    await putFile("photo-2", bytes(2));
    mockFs.files.set(`${DIR}/notes.txt`, bytes(0));
    mockFs.dirs.add(`${DIR}/nested.bin`);
    expect((await listFiles()).sort()).toEqual(["photo-1", "photo-2"]);
  });

  it("wipes the whole folder and tolerates a missing one", async () => {
    await expect(wipeFiles()).resolves.toBeUndefined();
    await putFile("photo-1", bytes(1));
    await wipeFiles();
    expect(mockFs.dirs.has(DIR)).toBe(false);
    expect(await listFiles()).toEqual([]);
  });
});
