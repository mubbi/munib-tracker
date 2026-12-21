/**
 * Imla'i (modern spelling) Qur'an text: the Tanzil "Simple" file, hosted unchanged
 * in the script pack (its terms forbid changing it). Read-only parsing here.
 */

/** Each ayah's Imla'i text by `surah:ayah`. */
export type ImlaeiText = ReadonlyMap<string, string>;

const TOTAL_AYAHS = 6236;

/**
 * Parses Tanzil's `surah|ayah|text` lines (the copyright block's `#` lines are
 * skipped). Tanzil prints the basmala before the first ayah of every surah except
 * Al-Fatiha (where it is ayah 1) and At-Tawbah. The reader draws the basmala in the
 * surah header, so it is left off that ayah here, as the Uthmani text does.
 */
export function parseTanzilText(raw: string): ImlaeiText {
  const ayahs = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const first = line.indexOf("|");
    const second = line.indexOf("|", first + 1);
    if (first < 0 || second < 0) continue;
    ayahs.set(`${line.slice(0, first)}:${line.slice(first + 1, second)}`, line.slice(second + 1));
  }
  if (ayahs.size !== TOTAL_AYAHS) {
    throw new Error(`Imla'i text: expected ${TOTAL_AYAHS} ayahs, found ${ayahs.size}`);
  }
  const basmala = `${ayahs.get("1:1") ?? ""} `;
  for (let surah = 2; surah <= 114; surah += 1) {
    if (surah === 9) continue;
    const key = `${surah}:1`;
    const text = ayahs.get(key);
    if (text?.startsWith(basmala)) ayahs.set(key, text.slice(basmala.length));
  }
  return ayahs;
}
