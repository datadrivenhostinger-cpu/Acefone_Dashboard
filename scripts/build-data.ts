import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { addDays } from "../src/lib/dates";
import { buildRaw, buildReport } from "../src/lib/pipeline/build";
import { type Cell, DATASETS, header } from "../src/lib/pipeline/datasets";
import { writeSnapshot } from "../src/lib/pipeline/snapshot";
import { writeJson } from "../src/lib/pipeline/store";
import { validate } from "../src/lib/pipeline/validate";
import { type Build, BUILD_FILE, buildHash, loadInputs, readPlan, readStatus, VALIDATION_FILE, type Validation } from "./_data";
import { run } from "./_shared";

const SNAPSHOT_DIR = "snapshots";

run(async () => {
  const input = await loadInputs();
  const raw = buildRaw(input, readPlan().createdAt);
  const report = buildReport(input, raw);
  const checks = validate(input, [...raw, ...report]);
  // The Performance Report keeps to the standard periods. Sunday-Saturday weeks appear only in the client's own tab.
  const published = report.map((t) => ({ ...t, rows: t.name === "client_traffic" ? t.rows : t.rows.filter((r) => r[0] !== "week_sun_sat") }));
  const tables = [...raw, ...published];
  console.table(checks.map((c) => ({ check: c.name, result: c.ok ? "pass" : "FAIL", detail: c.detail })));
  console.table(
    tables.map((t) => ({
      table: t.name,
      sheet: DATASETS[t.name].sheet,
      rows: t.rows.length,
      cells: (t.rows.length + 1) * header(t.name).length,
    })),
  );

  const hash = buildHash(tables);
  const ok = checks.every((c) => c.ok);
  writeJson(BUILD_FILE, { builtAt: new Date().toISOString(), hash, tables } satisfies Build);
  writeJson(VALIDATION_FILE, { hash, ok } satisfies Validation);
  if (!ok) throw new Error("Validation failed, so nothing can be published.");

  const absent = (rows: Cell[][], { start, end }: { start: string; end: string }) => {
    const seen = new Set(rows.map((r) => r[0]));
    const out: string[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) if (!seen.has(d)) out.push(d);
    return out;
  };
  const rowsOf = (name: string) => raw.find((t) => t.name === name)!.rows;
  const manifest = writeSnapshot(SNAPSHOT_DIR, hash, [...raw, ...report], { keywords: input.keywords, pages: input.pages }, {
    builtAt: new Date().toISOString(),
    retrievedAt: readStatus().lastExtraction ?? readPlan().createdAt,
    range: input.range,
    missingDates: {
      gsc: absent(rowsOf("gsc_daily"), input.range.gsc),
      ga4: absent(rowsOf("ga4_channel_daily"), input.range.ga4),
    },
    checks: checks.map(({ name, detail }) => ({ name, detail })),
  });
  let size = 0;
  let zipped = 0;
  for (const file of manifest.files) {
    const content = readFileSync(path.join(SNAPSHOT_DIR, hash, file));
    size += content.length;
    zipped += gzipSync(content).length;
  }
  const mb = (n: number) => `${(n / 1e6).toFixed(2)} MB`;
  console.log(`Built tables: ${mb(statSync(BUILD_FILE).size)}; snapshot ${hash}: ${manifest.files.length} files, ${mb(size)}, ${mb(zipped)} compressed`);
});
