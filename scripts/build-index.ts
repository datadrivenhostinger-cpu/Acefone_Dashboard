import { readFileSync } from "node:fs";
import { DERIVED_TABLES, derivedFiles } from "../src/lib/pipeline/derived";
import type { Manifest, SnapshotTable } from "../src/lib/pipeline/snapshot";
import { writeJson } from "../src/lib/pipeline/store";
import { run } from "./_shared";

/**
 * Adds the derived index files to the current snapshot. No requests are made and no existing table is
 * touched. New snapshots get these files from build:data, so this is only for one written before them.
 */
run(async () => {
  const manifest = JSON.parse(readFileSync("snapshots/manifest.json", "utf8")) as Manifest;
  const dir = `snapshots/${manifest.version}`;
  const read = <T>(name: string) => JSON.parse(readFileSync(`${dir}/${name}.json`, "utf8")) as T;
  const tables = new Map(DERIVED_TABLES.map((n) => [n, read<SnapshotTable>(n)]));
  const { keywords } = read<Parameters<typeof derivedFiles>[0]>("lists");
  const made: string[] = [];
  for (const [file, build] of derivedFiles({ table: (n) => tables.get(n)!, keywords, range: manifest.range.gsc, missing: manifest.missingDates.gsc })) {
    const value = build();
    writeJson(`${dir}/${file}`, value);
    made.push(file);
    console.log(file, `${Math.round(JSON.stringify(value).length / 1024)} KB`);
  }
  // Named in the manifest last, so a page never looks for a file that is not there yet.
  writeJson("snapshots/manifest.json", { ...manifest, files: [...manifest.files.filter((f) => !made.includes(f)), ...made] });
});
