import { releaseVaultRecord } from "./sync-state";
import { notifyVaultChange } from "./vault";
import { VAULT_KEYRING_ENTITY } from "./vault-docs";
import { fitsVaultRecordCap, VAULT_BLOB_ENTITIES } from "./vault-sync";

jest.mock("./vault", () => ({
  canSyncVaultDocs: jest.fn(async () => false),
  mergeDocEnvelopes: jest.fn(),
  notifyVaultChange: jest.fn(),
  processVaultInbox: jest.fn(async () => {}),
}));
jest.mock("./sync-state", () => ({
  ...jest.requireActual("./sync-state"),
  releaseVaultRecord: jest.fn(),
}));

const notify = jest.mocked(notifyVaultChange);
const release = jest.mocked(releaseVaultRecord);

function entity(name: string) {
  const found = VAULT_BLOB_ENTITIES.find((e) => e.entity === name);
  if (!found) throw new Error(`no entity ${name}`);
  return found;
}

describe("vault blob entities (edge cases)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("treats a value that can't be serialised as over the cap", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(fitsVaultRecordCap(circular)).toBe(false);
    expect(fitsVaultRecordCap({ small: true })).toBe(true);
  });

  it("reloads a document by notifying its own id", async () => {
    await entity("vault_debts").reload();
    expect(notify).toHaveBeenCalledWith("debts");
  });

  it("reloads the keyring by notifying the status", async () => {
    await entity(VAULT_KEYRING_ENTITY).reload();
    expect(notify).toHaveBeenCalledWith("status");
  });

  it("notifies the status only when a hold was actually released", async () => {
    const debts = entity("vault_debts");
    release.mockResolvedValueOnce(false);
    await debts.releaseHold?.("2026-11-01T00:00:00.000Z");
    expect(release).toHaveBeenCalledWith("vault_debts", "2026-11-01T00:00:00.000Z");
    expect(notify).not.toHaveBeenCalled();

    release.mockResolvedValueOnce(true);
    await debts.releaseHold?.("2026-11-02T00:00:00.000Z");
    expect(notify).toHaveBeenCalledWith("status");
  });

  it("keeps the local keyring when neither side is a valid keyring", async () => {
    const local = { not: "a keyring" };
    await expect(entity(VAULT_KEYRING_ENTITY).merge(local, { junk: 1 })).resolves.toBe(local);
  });
});
