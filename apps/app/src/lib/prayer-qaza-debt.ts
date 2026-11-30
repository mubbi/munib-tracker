import type { PrayerId, PrayerLog, PrayerStatus } from "@munib-tracker/shared/types";
import { isQazaPrayer } from "@munib-tracker/shared/validators";

import { QazaRepository } from "@/db";

const QAZA_DEBT_STATUSES = new Set<PrayerStatus>(["missed", "qaza"]);

export type ReconcileQazaDebtOptions = {
  addToQaza?: boolean;
  /**
   * The local day of the Salah being edited. It links the debt change to that
   * day, so two devices recording the same change count it once (D78).
   */
  date?: string;
};

/** Updates the obligatory qaza counter when entering or leaving missed/qaza status. */
export async function reconcileQazaDebtForStatusChange(
  prayerId: PrayerId,
  previous: PrayerStatus,
  next: PrayerStatus,
  existingLog: PrayerLog | undefined,
  options?: ReconcileQazaDebtOptions,
): Promise<boolean | undefined> {
  if (!isQazaPrayer(prayerId)) {
    return existingLog?.qazaDebtAdded;
  }

  // Prefer the persisted log status over UI/memory — calendar vs home can diverge.
  const priorStatus = existingLog?.status ?? previous;
  const wasInQazaDebtStatus = QAZA_DEBT_STATUSES.has(priorStatus);
  const isInQazaDebtStatus = QAZA_DEBT_STATUSES.has(next);
  const debtDate = options?.date ?? existingLog?.date;
  // Linked to the day when it is known, so two devices count the same change once (D78).
  const addDebt = (by: number) =>
    debtDate
      ? QazaRepository.incrementRemaining(prayerId, by, { date: debtDate })
      : QazaRepository.incrementRemaining(prayerId, by);

  if (isInQazaDebtStatus && !wasInQazaDebtStatus) {
    if (options?.addToQaza) {
      await addDebt(1);
      return true;
    }
    return false;
  }

  if (wasInQazaDebtStatus && !isInQazaDebtStatus) {
    // Only unwind debt we know was added. Legacy logs without the flag that were
    // already in a debt status keep the previous `!== false` behavior so old
    // missed entries still decrement once when cleared.
    const shouldUnwind =
      existingLog?.qazaDebtAdded === true ||
      (existingLog?.qazaDebtAdded == null && existingLog != null);
    if (shouldUnwind) {
      await addDebt(-1);
    }
    // The debt is settled — clear the link so the log no longer claims it.
    return false;
  }

  return existingLog?.qazaDebtAdded;
}
