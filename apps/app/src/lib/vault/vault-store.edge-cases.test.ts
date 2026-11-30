import { act, renderHook, waitFor } from "@testing-library/react-native";

import { captureAppStateListener } from "@/test-support/app-state";

import { putItem, type VaultDoc } from "./doc-merge";
import { VaultError } from "./errors";
import type { VaultChange, VaultStatus } from "./vault";
import { registerVaultDocMerge } from "./vault-docs";
import {
  createVaultStore,
  reloadVaultStores,
  useVaultStatus,
  vaultStatusStore,
} from "./vault-store";

const mockVault = {
  read: jest.fn(),
  update: jest.fn(),
  write: jest.fn(),
  getVaultStatus: jest.fn(),
  retryVaultKeyAccess: jest.fn(),
};

// vault-store subscribes at import time (before `mockVault` exists), so the
// listener set lives in the factory.
jest.mock("./vault", () => {
  const mockListeners = new Set<unknown>();
  return {
    read: (...args: unknown[]) => mockVault.read(...args),
    update: (...args: unknown[]) => mockVault.update(...args),
    write: (...args: unknown[]) => mockVault.write(...args),
    getVaultStatus: () => mockVault.getVaultStatus(),
    retryVaultKeyAccess: () => mockVault.retryVaultKeyAccess(),
    __listeners: mockListeners,
    onVaultChange: (listener: unknown) => {
      mockListeners.add(listener);
      return () => mockListeners.delete(listener);
    },
  };
});
jest.mock("./vault-docs", () => ({
  ...jest.requireActual("./vault-docs"),
  registerVaultDocMerge: jest.fn(),
}));

const appState = captureAppStateListener();

type Note = { text: string };
const T1 = "2026-11-01T00:00:00.000Z";
const empty = (): VaultDoc<Note> => ({ v: 1, items: {} });
const withNote = (id: string, text: string) => putItem(empty(), id, { text }, T1);

function emit(change: VaultChange): void {
  const { __listeners } = jest.requireMock<{
    __listeners: Set<(change: VaultChange) => void>;
  }>("./vault");
  for (const listener of [...__listeners]) listener(change);
}

function status(overrides: Partial<VaultStatus> = {}): VaultStatus {
  return {
    state: "ready",
    lockReason: null,
    canUnlock: false,
    syncEnabled: false,
    hasKeyring: false,
    syncAvailableFromOtherDevice: false,
    heldDocs: [],
    ...overrides,
  };
}

const merge = jest.fn((local: VaultDoc<unknown>) => local);
const notes = createVaultStore<Note>("muhasabah", { merge });

function resetNotes(): void {
  notes.store.setState({ doc: empty(), items: [], status: "idle", error: null, isReady: false });
}

describe("createVaultStore (vault mocked)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetNotes();
    vaultStatusStore.setState({ status: null });
    mockVault.read.mockResolvedValue(empty());
    mockVault.getVaultStatus.mockResolvedValue(status());
  });

  it("registers a custom merge for the document", () => {
    expect(jest.mocked(registerVaultDocMerge)).not.toHaveBeenCalledWith("debts", expect.anything());
    createVaultStore<Note>("debts", { merge });
    expect(jest.mocked(registerVaultDocMerge)).toHaveBeenCalledWith("debts", merge);
  });

  it("does not register a merge when none is given", () => {
    createVaultStore<Note>("wasiyyah");
    expect(jest.mocked(registerVaultDocMerge)).not.toHaveBeenCalled();
  });

  describe("load errors", () => {
    it.each([
      ["vault-locked", "locked"],
      ["vault-key-mismatch", "locked"],
      ["vault-corrupt", "error"],
    ] as const)("maps %s to status %s", async (code, expected) => {
      mockVault.read.mockRejectedValueOnce(new VaultError(code));
      await notes.actions.load();
      expect(notes.store.getState()).toMatchObject({
        status: expected,
        error: code,
        isReady: true,
      });
    });

    it("reports a non-vault failure as unavailable", async () => {
      mockVault.read.mockRejectedValueOnce(new Error("disk"));
      await notes.actions.load();
      expect(notes.store.getState()).toMatchObject({
        status: "error",
        error: "vault-unavailable",
      });
    });

    it("does not flash loading once ready", async () => {
      await notes.actions.load();
      const seen: string[] = [];
      const off = notes.store.subscribe(() => seen.push(notes.store.getState().status));
      await notes.actions.load();
      off();
      expect(seen).not.toContain("loading");
    });
  });

  describe("writes", () => {
    it("puts an item through update and applies the result", async () => {
      mockVault.update.mockImplementationOnce(
        async (_id: string, mutate: (doc: VaultDoc<Note>) => VaultDoc<Note>) => mutate(empty()),
      );
      await notes.actions.put("a", { text: "hello" });
      expect(mockVault.update).toHaveBeenCalledWith(
        "muhasabah",
        expect.any(Function),
        expect.any(String),
      );
      expect(notes.store.getState().items.map((i) => i.text)).toEqual(["hello"]);
    });

    it("removes an item through update", async () => {
      mockVault.update.mockImplementationOnce(
        async (_id: string, mutate: (doc: VaultDoc<Note>) => VaultDoc<Note>) =>
          mutate(withNote("a", "x")),
      );
      await notes.actions.remove("a");
      expect(notes.store.getState().items).toEqual([]);
      expect(notes.store.getState().doc.items.a?.deletedAt).toBeTruthy();
    });

    it("rejects and records the error when a put fails", async () => {
      mockVault.update.mockRejectedValueOnce(new VaultError("vault-too-large"));
      await expect(notes.actions.put("a", { text: "x" })).rejects.toMatchObject({
        code: "vault-too-large",
      });
      expect(notes.store.getState()).toMatchObject({ status: "error", error: "vault-too-large" });
    });

    it("rejects and records the error when a remove fails", async () => {
      mockVault.update.mockRejectedValueOnce(new VaultError("vault-locked"));
      await expect(notes.actions.remove("a")).rejects.toMatchObject({ code: "vault-locked" });
      expect(notes.store.getState().status).toBe("locked");
    });

    it("replaces the whole document", async () => {
      const doc = withNote("b", "imported");
      mockVault.write.mockResolvedValueOnce(undefined);
      await notes.actions.replace(doc);
      expect(mockVault.write).toHaveBeenCalledWith("muhasabah", doc);
      expect(notes.store.getState().items.map((i) => i.text)).toEqual(["imported"]);
    });

    it("rejects and records the error when a replace fails", async () => {
      mockVault.write.mockRejectedValueOnce(new VaultError("vault-unavailable"));
      await expect(notes.actions.replace(empty())).rejects.toMatchObject({
        code: "vault-unavailable",
      });
      expect(notes.store.getState().error).toBe("vault-unavailable");
    });
  });

  describe("change notifications", () => {
    it("reloads a loaded store on its own document and on status changes", async () => {
      await notes.actions.load();
      mockVault.read.mockClear();
      emit("muhasabah");
      emit("status");
      emit("debts");
      await waitFor(() => expect(mockVault.read).toHaveBeenCalledTimes(2));
    });

    it("ignores changes before the first load", () => {
      emit("muhasabah");
      expect(mockVault.read).not.toHaveBeenCalled();
    });
  });

  describe("hooks", () => {
    it("loads on mount and exposes items, one item and the status", async () => {
      mockVault.read.mockResolvedValue(withNote("a", "hello"));
      const { result } = await renderHook(() => {
        notes.useEnsureLoaded();
        return {
          items: notes.useItems(),
          item: notes.useItem("a"),
          missing: notes.useItem("zzz"),
          status: notes.useStatus(),
        };
      });
      await waitFor(() => expect(result.current.status.status).toBe("ready"));
      expect(result.current.items.map((i) => i.text)).toEqual(["hello"]);
      expect(result.current.item?.text).toBe("hello");
      expect(result.current.missing).toBeUndefined();
      expect(result.current.status.error).toBeNull();
    });

    it("does not reload a store that is already ready", async () => {
      await notes.actions.load();
      mockVault.read.mockClear();
      await renderHook(() => notes.useEnsureLoaded());
      expect(mockVault.read).not.toHaveBeenCalled();
    });
  });
});

describe("vault status store", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetNotes();
    vaultStatusStore.setState({ status: null });
    mockVault.read.mockResolvedValue(empty());
    mockVault.getVaultStatus.mockResolvedValue(status());
  });

  it("loads the status on first use only", async () => {
    const { result } = await renderHook(() => useVaultStatus());
    await waitFor(() => expect(result.current?.state).toBe("ready"));
    expect(mockVault.getVaultStatus).toHaveBeenCalledTimes(1);

    await renderHook(() => useVaultStatus());
    expect(mockVault.getVaultStatus).toHaveBeenCalledTimes(1);
  });

  it("refreshes on status changes only after the first load", async () => {
    emit("status");
    expect(mockVault.getVaultStatus).not.toHaveBeenCalled();

    await act(() => vaultStatusStore.getState().refresh());
    emit("status");
    emit("debts");
    await waitFor(() => expect(mockVault.getVaultStatus).toHaveBeenCalledTimes(2));
  });

  it("reloads the status and every loaded store", async () => {
    await notes.actions.load();
    await vaultStatusStore.getState().refresh();
    mockVault.read.mockClear();
    mockVault.getVaultStatus.mockClear();

    await reloadVaultStores();
    expect(mockVault.getVaultStatus).toHaveBeenCalledTimes(1);
    expect(mockVault.read).toHaveBeenCalledWith("muhasabah");
  });

  it("skips the status when it was never loaded", async () => {
    await reloadVaultStores();
    expect(mockVault.getVaultStatus).not.toHaveBeenCalled();
    expect(mockVault.read).not.toHaveBeenCalled();
  });

  it("retries the key store on foreground while the key is unavailable", async () => {
    expect(appState.isArmed()).toBe(false);
    mockVault.getVaultStatus.mockResolvedValue(
      status({ state: "unavailable", lockReason: "key-unavailable" }),
    );
    await vaultStatusStore.getState().refresh();
    await vaultStatusStore.getState().refresh();
    expect(appState.spy).toHaveBeenCalledTimes(1);

    appState.emit("background");
    expect(mockVault.retryVaultKeyAccess).not.toHaveBeenCalled();
    appState.emit("active");
    expect(mockVault.retryVaultKeyAccess).toHaveBeenCalledTimes(1);

    vaultStatusStore.setState({ status: status() });
    appState.emit("active");
    expect(mockVault.retryVaultKeyAccess).toHaveBeenCalledTimes(1);
  });
});
