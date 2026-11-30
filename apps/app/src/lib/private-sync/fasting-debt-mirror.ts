import { DB_KEYS } from "@/db/keys";
import { QazaRepository } from "@/db/repositories/qaza-repository";
import { readJSON, updateJSON } from "@/db/store";
import type { FastingDayClaim } from "@/sync/qaza-ops";

import type { VaultMirror } from "./vault-mirror";

/**
 * Vault document `fastingdebt` (D78, amended 2026-11-30): which Ramadan days
 * were added to the fasting debt, and by which operation of the plaintext
 * counter log. The days include excused ones (hayd, nifas, illness), so they
 * sync only here, as ciphertext; the counter log itself (`qaza_ops`) carries
 * fasting operations with no day at all.
 *
 * The local `fasting_day_claims` collection stays the source of truth on the
 * device. One item per claim (`"<date>|<operation id>"`): items are never
 * edited, only added or removed, so two devices claiming the same day simply
 * end up with two items and nothing has to be merged inside an item.
 *
 * When claims arrive from another device, the duplicates they reveal are
 * voided in the counter log (`QazaRepository.dedupeFastingDayClaims`): each day
 * then counts once on every device. Until the vault is set up and unlocked on a
 * device nothing here runs; its claims stay local and its counts stay as they
 * are.
 */
type ClaimMap = Record<string, FastingDayClaim>;

function isClaim(value: unknown): value is FastingDayClaim {
  if (value === null || typeof value !== "object") return false;
  const claim = value as Partial<FastingDayClaim>;
  return (
    typeof claim.date === "string" && typeof claim.op === "string" && typeof claim.at === "string"
  );
}

async function readLocal(): Promise<ClaimMap> {
  const map = await readJSON<ClaimMap>(DB_KEYS.fastingDayClaims, {});
  const items: ClaimMap = {};
  for (const [id, claim] of Object.entries(map ?? {})) {
    if (isClaim(claim)) items[id] = { date: claim.date, op: claim.op, at: claim.at };
  }
  return items;
}

async function applyToLocal(changes: Record<string, FastingDayClaim | null>): Promise<void> {
  await updateJSON<ClaimMap>(DB_KEYS.fastingDayClaims, {}, (current) => {
    const next = { ...current };
    for (const [id, claim] of Object.entries(changes)) {
      if (claim && isClaim(claim)) next[id] = { date: claim.date, op: claim.op, at: claim.at };
      else delete next[id];
    }
    return next;
  });
  // Another device counted days this one counted too: void the duplicates.
  // (The sync engine refreshes the tracker store once the sync is through.)
  await QazaRepository.dedupeFastingDayClaims();
}

export const fastingDebtMirror: VaultMirror<FastingDayClaim> = {
  docId: "fastingdebt",
  readLocal,
  applyToLocal,
};
