// Entrypoint for the data build pipeline.
//
//   node apps/app/scripts/build-data/index.mjs            # build everything
//   node apps/app/scripts/build-data/index.mjs quran      # build a subset
//
// Each builder fetches from no-key CDNs (cached under .cache/), normalizes to
// the shared schemas, writes committed output (JSON assets + regenerated TS
// content), and returns its manifest dataset entries.

import { buildAdhkar } from "./build-adhkar.mjs";
import { buildHadithHighlights } from "./build-hadith-highlights.mjs";
import { buildMiqat } from "./build-miqat.mjs";
import { buildNames } from "./build-names.mjs";
import { buildQuran } from "./build-quran.mjs";
import { buildQuranImlaei } from "./build-quran-imlaei.mjs";
import { mergeManifest, writeManifest } from "./manifest.mjs";
import { buildRemoteSources } from "./remote-sources.mjs";

const BUILDERS = {
  quran: buildQuran,
  // Imla'i (Tanzil Simple Clean) text for ayah search; reads quran/meta.json.
  imlaei: buildQuranImlaei,
  adhkar: buildAdhkar,
  names: buildNames,
  hadith: buildHadithHighlights,
  miqat: buildMiqat,
  // Pinned remote datasets (fetched by the app on demand; manifest entry only).
  remote: buildRemoteSources,
};

async function main() {
  const requested = process.argv.slice(2);
  const names = requested.length ? requested : Object.keys(BUILDERS);

  const datasets = [];
  for (const name of names) {
    const builder = BUILDERS[name];
    if (!builder) {
      console.error(`Unknown builder "${name}". Available: ${Object.keys(BUILDERS).join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(`\n▶ building: ${name}`);
    const entries = await builder();
    for (const entry of entries ?? []) datasets.push(entry);
    console.log(`✓ ${name} done`);
  }

  // A full build rewrites the manifest; a partial run only replaces its own
  // entries, so it never drops datasets from other builders.
  if (!requested.length) {
    await writeManifest(datasets);
    console.log("\n✓ wrote assets/data/manifest.json");
  } else {
    await mergeManifest(datasets);
    console.log("\n✓ updated assets/data/manifest.json (partial)");
  }
  console.log("\nAll done.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
