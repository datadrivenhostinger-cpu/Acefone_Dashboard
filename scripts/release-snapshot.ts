import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expiredKeys, snapshotUpload } from "../src/lib/pipeline/release";
import type { Manifest } from "../src/lib/pipeline/snapshot";
import { readJson } from "../src/lib/pipeline/store";
import { run } from "./_shared";

const [OUT, RELEASED] = ["release", "data/state/released.json"];

/**
 * Prepares the current snapshot for the private store. It uploads nothing: the workflow sends files.json
 * first and manifest.json last. With --expired <list>, it names old files that can go.
 */
run(async () => {
  const manifest = readJson<Manifest>("snapshots/manifest.json");
  if (!manifest) throw new Error('No snapshot. Run "npm run build:data" first.');
  mkdirSync(OUT, { recursive: true });
  const at = process.argv.indexOf("--expired");
  if (at !== -1) {
    const stored = (JSON.parse(readFileSync(process.argv[at + 1] ?? "", "utf8")) as { name: string }[]).map((k) => k.name);
    // Runs before the release is recorded, so this is still the version clients saw until now.
    const keys = expiredKeys(stored, [manifest.version, readJson<{ version: string }>(RELEASED)?.version]);
    writeFileSync(`${OUT}/expired.json`, JSON.stringify(keys));
    return console.log(`${keys.length} old files can be removed.`);
  }
  const { files, pointer } = snapshotUpload(manifest, (f) => readFileSync(`snapshots/${manifest.version}/${f}`, "utf8"));
  writeFileSync(`${OUT}/files.json`, JSON.stringify(files));
  writeFileSync(`${OUT}/manifest.json`, pointer.value);
  console.log(`Snapshot ${manifest.version}: ${files.length} files ready.`);
});
