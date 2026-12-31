import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { Inputs } from "./build";
import { type Cell, header, type Table } from "./datasets";
import { DERIVED_TABLES, derivedFiles } from "./derived";
import { writeJson } from "./store";

/** The dashboard reads snapshots/manifest.json, which names one complete version folder. */
export type Manifest = {
  version: string;
  builtAt: string;
  retrievedAt: string;
  range: Inputs["range"];
  /** Dates inside the range for which a source returned nothing at all. */
  missingDates: { gsc: string[]; ga4: string[] };
  rowCounts: Record<string, number>;
  checks: { name: string; detail: string }[];
  months: string[];
  reports: Record<string, { start: string; end: string; dataEnd: string; status: string }[]>;
  files: string[];
};
export type SnapshotTable = { columns: string[]; rows: Cell[][] };

export const DAILY_TABLES = [
  "gsc_daily",
  "keyword_daily",
  "ga4_channel_daily",
  "ga4_page_daily",
  "ai_daily",
  "chatgpt_page_daily",
  "ga4_period",
];
/** The client's own definitions. Absent from a snapshot built before they were collected. */
export const CLIENT_TABLES = ["client_daily", "client_period", "keyword_page_daily"];

function split(table: Table, column: string): Map<string, Cell[][]> {
  const at = header(table.name).indexOf(column);
  const out = new Map<string, Cell[][]>();
  for (const row of table.rows) {
    const key = String(row[at]);
    const list = out.get(key);
    if (list) list.push(row);
    else out.set(key, [row]);
  }
  return out;
}

/**
 * Splits the build into small files so each page reads only what it needs. The manifest
 * is replaced last, so a reader sees the old version or the new one, never a mixture.
 */
export function writeSnapshot(
  dir: string,
  version: string,
  tables: Table[],
  lists: Pick<Inputs, "keywords" | "pages">,
  info: Omit<Manifest, "version" | "rowCounts" | "months" | "reports" | "files">,
): Manifest {
  const table = (name: string) => tables.find((t) => t.name === name)!;
  const files: string[] = [];
  const save = (file: string, value: unknown) => {
    writeJson(path.join(dir, version, file), value);
    files.push(file);
  };
  for (const name of [...DAILY_TABLES, ...CLIENT_TABLES.filter((n) => table(n))]) save(`${name}.json`, { columns: header(name), rows: table(name).rows });

  save("lists.json", lists);
  if (DERIVED_TABLES.every((n) => table(n))) {
    const plain = (name: string): SnapshotTable => ({ columns: header(name), rows: table(name).rows });
    for (const [file, build] of derivedFiles({ table: plain, keywords: lists.keywords, range: info.range.gsc, missing: info.missingDates.gsc })) save(file, build());
  }

  const months = split(table("gsc_breakdown_monthly"), "month");
  for (const [month, rows] of months) {
    for (const dimension of ["keyword", "page", "device", "country"]) {
      const at = header("gsc_breakdown_monthly").indexOf("dimension");
      save(`breakdown/${month}-${dimension}.json`, {
        columns: header("gsc_breakdown_monthly"),
        rows: rows.filter((r) => r[at] === dimension),
      });
    }
  }

  const reports: Manifest["reports"] = {};
  const names = ["summary", "keywords", "pages", "ai_chatgpt"];
  const byStart = new Map(names.map((n) => [n, split(table(n), "period_start")]));
  for (const row of table("summary").rows) {
    const [type, start, end, dataEnd, status] = row as string[];
    const list = (reports[type] ??= []);
    if (list.some((p) => p.start === start)) continue;
    // GSC and GA4 can end on different days; summary lists GSC first.
    list.push({ start, end, dataEnd, status });
    save(
      `reports/${type}-${start}.json`,
      Object.fromEntries(
        names.map((n) => [n, { columns: header(n), rows: (byStart.get(n)!.get(start) ?? []).filter((r) => r[0] === type) }]),
      ),
    );
  }
  for (const list of Object.values(reports)) list.sort((a, b) => (a.start < b.start ? -1 : 1));

  const manifest: Manifest = {
    version,
    ...info,
    rowCounts: Object.fromEntries(tables.map((t) => [t.name, t.rows.length])),
    months: [...months.keys()].sort(),
    reports,
    files,
  };
  const previous = existsSync(path.join(dir, "manifest.json"))
    ? (JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest).version
    : null;
  writeJson(path.join(dir, "manifest.json"), manifest);
  // Keep the version just replaced, so a page that is still reading it can finish.
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[0-9a-f]{16}$/.test(entry.name) && entry.name !== version && entry.name !== previous) {
      rmSync(path.join(dir, entry.name), { recursive: true });
    }
  }
  return manifest;
}
