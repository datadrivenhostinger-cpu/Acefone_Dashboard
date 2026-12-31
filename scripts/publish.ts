import { requireEnv } from "../src/lib/env";
import { parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { DATASETS, schemaErrors, type Table } from "../src/lib/pipeline/datasets";
import { publish } from "../src/lib/pipeline/publish";
import { readJson, writeJson } from "../src/lib/pipeline/store";
import { type Build, BUILD_FILE, buildHash, updateStatus, VALIDATION_FILE, type Validation } from "./_data";
import { run } from "./_shared";

/** Publishes the validated build, or with --restore <file> puts a saved copy back. */
run(async () => {
  if (!process.argv.includes("--confirm")) throw new Error("This changes the two destination spreadsheets. Add --confirm.");
  const at = process.argv.indexOf("--restore");
  let tables: Table[];
  if (at !== -1) {
    const saved = readJson<{ tables: Table[] }>(process.argv[at + 1] ?? "");
    if (!saved) throw new Error("Backup file not found.");
    tables = saved.tables;
    const errors = tables.flatMap(schemaErrors);
    if (errors.length) throw new Error(`Backup is not valid: ${errors[0]}`);
  } else {
    const build = readJson<Build>(BUILD_FILE);
    const validation = readJson<Validation>(VALIDATION_FILE);
    if (!build || !validation?.ok || validation.hash !== build.hash || buildHash(build.tables) !== build.hash) {
      throw new Error('No validated build. Run "npm run build:data" first.');
    }
    tables = build.tables;
  }

  const targets = { raw: "RAW_DATA_SPREADSHEET_ID", report: "PERFORMANCE_REPORT_SPREADSHEET_ID" } as const;
  const references = ["KEYWORD_REFERENCE_SPREADSHEET_ID", "PAGES_REFERENCE_SPREADSHEET_ID"] as const;
  const readOnly = references.map((name) => parseSpreadsheetId(requireEnv(name)));
  const client = sheetsClient({ write: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const status: Record<string, unknown> = {};
  for (const sheet of ["raw", "report"] as const) {
    const own = tables.filter((t) => DATASETS[t.name].sheet === sheet);
    if (own.length === 0) continue;
    const id = parseSpreadsheetId(requireEnv(targets[sheet]));
    if (readOnly.includes(id)) throw new Error("A destination is set to a reference spreadsheet. Nothing was changed.");
    console.log(`Publishing ${own.length} tabs to the ${sheet === "raw" ? "Raw Data" : "Performance Report"} spreadsheet`);
    const result = await publish(client, id, sheet, own, `data/backups/${stamp}-${sheet}.json`, { replace: at !== -1 });
    console.table(result.published);
    console.log(`Allocated cells in this spreadsheet: ${result.totalCells.toLocaleString("en")} of 10,000,000`);
    status[sheet] = { publishedAt: new Date().toISOString(), ...result };
  }
  writeJson("data/state/publication.json", status);
  updateStatus({ lastPublication: new Date().toISOString() });
});
