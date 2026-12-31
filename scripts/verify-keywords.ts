import { requireEnv } from "../src/lib/env";
import { parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { latestWindow, RANKING, type TrackerWindow, type Window } from "../src/lib/main-page";
import { header } from "../src/lib/pipeline/datasets";
import { request } from "../src/lib/pipeline/retry";
import { readJson, writeJson } from "../src/lib/pipeline/store";
import { keywordKey } from "../src/lib/references";
import { type Build, BUILD_FILE } from "./_data";
import { run } from "./_shared";

const TABS: [title: string, type: TrackerWindow][] = [
  ["Cloud Telephony (GSC)", "rolling_30"],
  ["AI Voice Agents (GSC)", "rolling_30"],
  ["Dialer (GSC)", "rolling_30"],
  ["Contact center (GSC)", "rolling_30"],
  ["Targeted KWs GSC", "week_thu_wed"],
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The client writes 101 when its lookup finds nothing. */
const NOT_FOUND = 101;

/** "Nov 27 - Dec 26" or "Dec 17 - 23" to a last date. The notes leave out the year, so the latest past one is used. */
function noteEnd(note: string, latest: string): string | null {
  const parts = [...note.matchAll(/([A-Z][a-z]{2})?[a-z]*\s*-?\s*(\d{1,2})(?!\d)/g)];
  const last = parts.at(-1);
  const month = MONTHS.indexOf(parts.findLast((p) => p[1])?.[1] ?? "") + 1;
  if (!last || month === 0) return null;
  const at = (year: number) => `${year}-${String(month).padStart(2, "0")}-${last[2].padStart(2, "0")}`;
  const year = Number(latest.slice(0, 4));
  return at(year) <= latest ? at(year) : at(year - 1);
}

/** Compares every dated column of the client's keyword tracker with the stored windows. Reads only. */
run(async () => {
  const build = readJson<Build>(BUILD_FILE)!;
  const table = (name: string) => build.tables.find((t) => t.name === name)!.rows;
  const at = (name: string) => header("keyword_tracker").indexOf(name);
  const latest = String(table("keyword_daily").at(-1)![0]);
  const stored = new Map(table("keyword_tracker").map((r) => [`${r[at("period_type")]}|${r[at("period_end")]}|${keywordKey(String(r[at("keyword")]))}`, r]));

  const { data } = await request("sheets", "keyword tracker cells", () =>
    sheetsClient().spreadsheets.get({
      spreadsheetId: parseSpreadsheetId(requireEnv("KEYWORD_REFERENCE_SPREADSHEET_ID")),
      ranges: TABS.map(([t]) => `'${t}'`),
      fields: "sheets(properties.title,data.rowData.values(effectiveValue,note))",
    }),
  );
  const results: Record<string, unknown>[] = [];
  const misses: Record<string, unknown>[] = [];
  const notFound: Record<string, unknown>[] = [];
  for (const [title, type] of TABS) {
    const rows = data.sheets!.find((s) => s.properties!.title === title)!.data![0].rowData!.map((r) => r.values ?? []);
    const top = rows.findIndex((r) => r.some((c) => c.effectiveValue?.stringValue?.trim() === "Keyword"));
    const keywordAt = rows[top].findIndex((c) => c.effectiveValue?.stringValue?.trim() === "Keyword");
    const columns = rows[top].flatMap((cell, i) => {
      const end = cell.note && noteEnd(cell.note, latest);
      const window: Window | null = end ? latestWindow(type, end) : null;
      return window && window.end === end ? [{ i, name: cell.effectiveValue?.stringValue ?? "", end }] : [];
    });
    for (const [n, { i, name, end }] of columns.entries()) {
      const tally = { compared: 0, equal: 0, "within 1": 0, "tracker says 101, Google has data": 0 };
      for (const row of rows.slice(top + 1)) {
        const original = row[keywordAt]?.effectiveValue?.stringValue ?? "";
        const value = row[i]?.effectiveValue?.numberValue;
        const key = keywordKey(original);
        if (!key || value === undefined || value === null) continue;
        const position = stored.get(`${type}|${end}|${key}`)?.[at("position")] as number | null | undefined;
        if (position === undefined) throw new Error(`${title} ${end}: "${key}" is not stored.`);
        if (value === NOT_FOUND) {
          if (position !== null) {
            tally["tracker says 101, Google has data"] += 1;
            if (n === columns.length - 1) notFound.push({ tab: title, keyword: key, position, cause: /[\u200B-\u200D\u2060\uFEFF]/.test(original) ? "invisible character" : original !== original.toLowerCase() ? "capital letters" : "unknown" });
          }
          continue;
        }
        tally.compared += 1;
        if (position === null) continue;
        const shown = Math.round(position);
        if (shown === value) tally.equal += 1;
        else if (n === columns.length - 1) misses.push({ tab: title, keyword: key, tracker: value, stored: position });
        if (Math.abs(shown - value) <= 1) tally["within 1"] += 1;
      }
      results.push({ tab: title, column: name, "window ends": end, definition: type === "rolling_30" ? RANKING.mainPage : RANKING.average, ...tally });
    }
  }
  console.table(results);
  console.log("Differences in the latest column of each tab:");
  console.table(misses);
  console.log(`Keywords the tracker calls 101 although Google has data (latest columns): ${notFound.length}`);
  console.table(Object.entries(Object.groupBy(notFound, (r) => String(r.cause))).map(([cause, list]) => ({ cause, keywords: list!.length })));
  writeJson("data/validation/keyword-tracker-comparison.json", { at: new Date().toISOString(), results, misses, notFound });
});
