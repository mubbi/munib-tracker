import { DB_KEYS } from "@/db/keys";
import { QazaRepository } from "@/db/repositories/qaza-repository";
import { readJSON } from "@/db/store";
import { putItem } from "@/lib/vault/doc-merge";
import { setUpVaultSync, unlockVault, vault } from "@/lib/vault/vault";
import {
  __resetBlobRebasesForTests,
  applyRemoteBlob,
  buildBlobRecords,
  reloadBlobStores,
} from "@/sync/blob-sync";
import type { FastingDayClaim, QazaOp, QazaOpLog } from "@/sync/qaza-ops";
import { buildSyncRecords } from "@/sync/records";
import {
  resetVaultTestState,
  switchToFreshDevice,
  TEST_PASSPHRASE,
} from "@/test-support/mocks/vault";

import { PRIVATE_VAULT_MIRRORS, reconcilePrivateMirrors } from "./index";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

/**
 * D78 (amended 2026-11-30): which Ramadan days were added to the fasting debt
 * is private (the list includes excused days). The plaintext counter log may
 * not say; the days sync only inside the encrypted `fastingdebt` vault document.
 */

const T0 = "2026-11-20T00:00:00.000Z";
const T1 = "2026-11-21T00:00:00.000Z";
const T2 = "2026-11-22T00:00:00.000Z";
const DAYS = ["2026-02-18", "2026-02-19", "2026-02-20"];
/** Anything that could give a day away: the dates themselves and their parts. */
const DAY_PATTERN = /2026-02-(18|19|20)|202602(18|19|20)/;

const remaining = async () => (await QazaRepository.getRoza()).remaining;
const fastingOps = async () =>
  (await readJSON<QazaOpLog>(DB_KEYS.qazaOps, { v: 1, ops: [] })).ops.filter(
    (op) => op.key === "roza",
  );
const localClaims = async () =>
  Object.values(await readJSON<Record<string, FastingDayClaim>>(DB_KEYS.fastingDayClaims, {}));

/** Everything one sync would push: typed records plus every blob record. */
async function pushPayload(nowIso: string) {
  const typed = buildSyncRecords({
    nowIso,
    prayerLogs: [],
    zikrProgress: [],
    qazaCounters: await QazaRepository.getCounters(),
    roza: await QazaRepository.getRoza(),
    preferences: { favoriteZikrIds: [], favoriteZikrOrder: [] } as never,
    tombstones: [],
    duaFavorites: { order: [] },
    duroodFavorites: { order: [] },
    nameFavorites: { order: [] },
    quranBookmarks: [],
    quranLastRead: null,
    hadithBookmarks: [],
    customTasbeeh: { items: [] },
  });
  return [...typed, ...(await buildBlobRecords(nowIso))];
}

/** The tablet accepted the same offer: its operations (plaintext log) and its claims (vault). */
function tablet(dates: string[], offsetMs = 5_000) {
  const ops: QazaOp[] = dates.map((_, index) => ({
    id: `tablet-${index}`,
    key: "roza",
    kind: "add",
    amount: 1,
    at: new Date(Date.now() + offsetMs + index).toISOString(),
    deviceId: "tablet",
  }));
  const claims: FastingDayClaim[] = dates.map((date, index) => ({
    date,
    op: `tablet-${index}`,
    at: ops[index]?.at ?? "",
  }));
  return { ops, claims };
}

async function pullLog(ops: QazaOp[]) {
  await applyRemoteBlob("qaza_ops", { value: { v: 1, ops } }, T2);
  await reloadBlobStores(["qaza_ops"]);
}

/** The tablet's claims as they arrive after the vault documents merged. */
async function vaultReceives(claims: FastingDayClaim[]) {
  await vault.update<FastingDayClaim>("fastingdebt", (doc) =>
    claims.reduce((next, claim) => putItem(next, `${claim.date}|${claim.op}`, claim, T2), doc),
  );
}

beforeEach(async () => {
  await resetVaultTestState();
  __resetBlobRebasesForTests();
});

it("is registered as a D46 private mirror", () => {
  expect(PRIVATE_VAULT_MIRRORS.map((mirror) => mirror.docId)).toContain("fastingdebt");
});

describe("what leaves the device", () => {
  it("no day appears anywhere in the pushed plaintext; the days go up as ciphertext only", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await QazaRepository.setRoza({ remaining: 2, completed: 0 });
    await QazaRepository.addRoza(3, { dates: DAYS });
    await QazaRepository.addRoza(-1, { dates: [DAYS[0] as string] }); // one taken back: a void
    await reconcilePrivateMirrors(T1);

    const records = await pushPayload(T1);

    // The whole payload, as the server would store it.
    const payload = JSON.stringify(records);
    expect(payload).not.toMatch(DAY_PATTERN);
    // The counter log is there, with the fasting operations and no day on any of them.
    const log = records.find((record) => record.entity === "qaza_ops");
    const ops = (log?.data as { value: QazaOpLog } | undefined)?.value.ops ?? [];
    expect(ops.filter((op) => op.key === "roza").map((op) => op.kind)).toEqual([
      "set",
      "add",
      "add",
      "add",
      "add", // the void
    ]);
    for (const op of ops) expect(op.date).toBeUndefined();
    // The derived numbers older builds read are right.
    expect(records.find((record) => record.id === "roza")?.data).toMatchObject({
      remaining: 4,
      completed: 0,
      ops: 1,
    });
    // The vault record is an envelope: ciphertext, key id, nothing readable.
    const sealed = records.find((record) => record.entity === "vault_fastingdebt");
    expect(
      Object.keys((sealed?.data as { value: object } | undefined)?.value ?? {}).sort(),
    ).toEqual(["alg", "ct", "iv", "keyId", "updatedAt", "v"]);
    // And it does hold the two days still counted.
    const doc = await vault.read<FastingDayClaim>("fastingdebt");
    const live = Object.values(doc.items).filter((item) => !item.deletedAt);
    expect(live.map((item) => item.date).sort()).toEqual([DAYS[1], DAYS[2]]);
  });

  it("without a vault nothing about the days is pushed at all, and the count is still right", async () => {
    await QazaRepository.setRoza({ remaining: 2, completed: 0 });
    await QazaRepository.addRoza(3, { dates: DAYS });
    await reconcilePrivateMirrors(T1);

    const records = await pushPayload(T1);

    expect(JSON.stringify(records)).not.toMatch(DAY_PATTERN);
    expect(records.some((record) => record.entity === "vault_fastingdebt")).toBe(false);
    expect(await readJSON(DB_KEYS.vaultFastingDebt, null)).toBeNull();
    expect(await remaining()).toBe(5);
    // The days are remembered on the device, so the same offer cannot add them twice.
    expect((await localClaims()).map((claim) => claim.date).sort()).toEqual(DAYS);
    await QazaRepository.addRoza(3, { dates: DAYS });
    expect(await remaining()).toBe(5);
  });
});

describe("two devices accept the same make-up offer", () => {
  it("vault on both: each day counts once after the claims meet", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await QazaRepository.setRoza({ remaining: 2, completed: 0 });
    await QazaRepository.addRoza(3, { dates: DAYS });
    await reconcilePrivateMirrors(T1);
    const other = tablet(DAYS);

    // The plaintext logs merge first: six operations, nothing says they are the same days.
    await pullLog(other.ops);
    expect(await remaining()).toBe(8);

    // Then the vault documents merge and the mirror applies the tablet's claims.
    await vaultReceives(other.claims);
    await reconcilePrivateMirrors(T2);

    expect(await remaining()).toBe(5);
    const voids = (await fastingOps()).filter((op) => op.voids);
    expect(voids).toHaveLength(3);
    // A void names an operation id; the pushed log still gives no day away.
    expect(JSON.stringify(await pushPayload(T2))).not.toMatch(DAY_PATTERN);
    // A second reconcile changes nothing.
    await reconcilePrivateMirrors(T2);
    expect(await remaining()).toBe(5);
    expect((await fastingOps()).filter((op) => op.voids)).toHaveLength(3);
  });

  it("vault only on the other device: the totals add up until this one sets its vault up, then reconcile", async () => {
    // No vault here.
    await QazaRepository.addRoza(3, { dates: DAYS });
    const other = tablet(DAYS);
    await pullLog(other.ops);
    await reconcilePrivateMirrors(T1);
    // Nothing can be reconciled yet; nothing is lost either.
    expect(await remaining()).toBe(6);
    expect(await readJSON(DB_KEYS.vaultFastingDebt, null)).toBeNull();

    // The vault is set up here later; the tablet's claims come with the document.
    await setUpVaultSync(TEST_PASSPHRASE, T1);
    await vaultReceives(other.claims);
    await reconcilePrivateMirrors(T2);

    expect(await remaining()).toBe(3);
    // This device's own claims went into the vault as well.
    const doc = await vault.read<FastingDayClaim>("fastingdebt");
    expect(Object.keys(doc.items)).toHaveLength(6);
  });

  it("vault locked when the offer is accepted: it works locally and reconciles after the unlock", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await reconcilePrivateMirrors(T0);
    // Same storage, but this device no longer holds the key (locked).
    switchToFreshDevice();

    await QazaRepository.setRoza({ remaining: 1, completed: 0 });
    await QazaRepository.addRoza(3, { dates: DAYS });
    await expect(reconcilePrivateMirrors(T1)).resolves.toEqual({ pushed: 0, applied: 0 });
    expect(await remaining()).toBe(4);
    // Locked: no day went into the plaintext instead.
    expect(JSON.stringify(await pushPayload(T1))).not.toMatch(DAY_PATTERN);
    const other = tablet(DAYS.slice(0, 2));
    await pullLog(other.ops);
    expect(await remaining()).toBe(6);

    await unlockVault({ passphrase: TEST_PASSPHRASE }, { enableSync: true });
    await vaultReceives(other.claims);
    await reconcilePrivateMirrors(T2);

    // Two of the three days were also counted on the tablet: 1 + 3.
    expect(await remaining()).toBe(4);
    expect((await localClaims()).length).toBe(5);
  });

  it("a day taken back here is removed from the vault document", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await QazaRepository.addRoza(2, { dates: DAYS.slice(0, 2) });
    await reconcilePrivateMirrors(T1);

    await QazaRepository.addRoza(-1, { dates: [DAYS[0] as string] });
    await reconcilePrivateMirrors(T2);

    const doc = await vault.read<FastingDayClaim>("fastingdebt");
    const live = Object.values(doc.items).filter((item) => !item.deletedAt);
    expect(live.map((item) => item.date)).toEqual([DAYS[1]]);
    expect(await remaining()).toBe(1);
  });
});
