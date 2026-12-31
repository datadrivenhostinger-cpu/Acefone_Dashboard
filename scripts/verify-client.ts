import { addDays } from "../src/lib/dates";
import { requireEnv } from "../src/lib/env";
import { parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { periodEnd } from "../src/lib/periods";
import { header } from "../src/lib/pipeline/datasets";
import { request } from "../src/lib/pipeline/retry";
import { readJson, writeJson } from "../src/lib/pipeline/store";
import { type Build, BUILD_FILE } from "./_data";
import { run } from "./_shared";

const TRACKER_SHEET = 1185306635;
const PAGES_SHEET = 144048419;
const SERIAL_ZERO = Date.UTC(1899, 11, 30);
type Value = { numberValue?: number | null; stringValue?: string | null };

/** Compares every Traffic Growth, GSC, AI and Pages cell of the client's tracker with the stored data. Reads only. */
run(async () => {
  const build = readJson<Build>(BUILD_FILE)!;
  const rows = (name: string) => build.tables.find((t) => t.name === name)!.rows;
  const users = new Map(rows("client_period").map((r) => [`${r[0]}|${r[1]}|${r[2]}|${r[4]}|${r[5]}`, Number(r[9])]));
  const sumDays = (list: unknown[][], pick: (r: unknown[]) => boolean, value: number) => {
    const byDate = new Map(list.filter(pick).map((r) => [String(r[0]), Number(r[value])]));
    return (start: string, end: string) => {
      let sum = 0;
      for (let d = start; d <= end; d = addDays(d, 1)) sum += byDate.get(d) ?? 0;
      return sum;
    };
  };
  const at = header("gsc_daily");
  const overall = (metric: string) => sumDays(rows("gsc_daily"), (r) => r[1] === "india" && r[2] === "all", at.indexOf(metric));
  const [clicks, impressions] = [overall("clicks"), overall("impressions")];
  const branded = sumDays(rows("client_daily"), (r) => r[1] === "gsc_clicks" && r[2] === "india" && r[3] === "client_branded", 4);

  const client = sheetsClient();
  const spreadsheetId = parseSpreadsheetId(requireEnv("PAGES_REFERENCE_SPREADSHEET_ID"));
  const { data: meta } = await request("sheets", "tracker tabs", () => client.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetId,title)" }));
  // Found by ID: an older hidden tab has almost the same name.
  const title = (id: number) => meta.sheets!.find((s) => s.properties!.sheetId === id)!.properties!.title!;
  const { data } = await request("sheets", "tracker cells", () =>
    client.spreadsheets.get({ spreadsheetId, ranges: [`'${title(TRACKER_SHEET)}'!A1:AT82`, `'${title(PAGES_SHEET)}'`], fields: "sheets(properties.sheetId,data.rowData.values.effectiveValue)" }),
  );
  const cells = (id: number): (Value | undefined)[][] =>
    data.sheets!.find((s) => s.properties!.sheetId === id)!.data![0].rowData!.map((r) => (r.values ?? []).map((c) => c.effectiveValue ?? undefined));
  const tracker = cells(TRACKER_SHEET);
  const label = (row: (Value | undefined)[], i: number) => row[i]?.stringValue?.trim() ?? "";
  const row = (name: string, after = 0) => tracker.findIndex((r, i) => i >= after && label(r, 0).toLowerCase().startsWith(name.toLowerCase()));

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep"];
  const columns = tracker[row("Traffic Growth")].flatMap((c, i) => {
    if (c?.numberValue) {
      const end = new Date(SERIAL_ZERO + c.numberValue * 86_400_000).toISOString().slice(0, 10);
      return [{ i, kind: "30 days", name: end, start: addDays(end, -29), end }];
    }
    const month = months.findIndex((m) => c?.stringValue?.trim().startsWith(m) && c.stringValue.trim().length < 15);
    const start = `2026-${String(month + 1).padStart(2, "0")}-01`;
    return month === -1 ? [] : [{ i, kind: "month", name: start.slice(0, 7), start, end: periodEnd("month", start) }];
  });
  type Column = (typeof columns)[number];
  const people = (definition: string, geography: string, item: string) => (c: Column) => users.get(`${definition}|${geography}|${item}|${c.start}|${c.end}`);
  const acquired = (geography: string, item = "organic_search") => people("acquisition_users", geography, item);

  const checks: { metric: string; row: number; values: (c: Column) => number | undefined; scale?: number }[] = [
    { metric: "Organic Worldwide", row: row("Organic Traffic (WW)"), values: acquired("worldwide") },
    { metric: "Organic US", row: row("Organic Traffic (US)"), values: acquired("united_states") },
    { metric: "Organic UK", row: row("Organic Traffic (UK)"), values: acquired("united_kingdom") },
    { metric: "Organic Others (distinct)", row: row("Organic Traffic (Others)"), values: acquired("others") },
    {
      metric: "Organic Others (tracker's subtraction)",
      row: row("Organic Traffic (Others)"),
      values: (c) => acquired("worldwide")(c) === undefined ? undefined : acquired("worldwide")(c)! - acquired("united_states")(c)! - acquired("united_kingdom")(c)! - acquired("india")(c)!,
    },
    { metric: "Organic India", row: row("Organic Traffic (India)"), values: acquired("india") },
    { metric: "Direct India", row: row("Direct Traffic"), values: acquired("india", "direct") },
    { metric: "Branded %", row: row("Branded Traffic %"), values: (c) => (branded(c.start, c.end) / clicks(c.start, c.end)) * 100, scale: 100 },
    { metric: "GSC clicks", row: row("Clicks"), values: (c) => clicks(c.start, c.end) },
    { metric: "GSC impressions", row: row("Impressions"), values: (c) => impressions(c.start, c.end) },
    ...(["Blog", "Homepage", "Products", "Solutions"] as const).flatMap((s) =>
      (["organic_section_users", "organic_landing_users"] as const).map((d) => ({
        metric: `Organic ${s} (${d === "organic_section_users" ? "viewed" : "landed"})`,
        row: row(`Org ${s}`),
        values: people(d, "india", s === "Homepage" ? "home" : s.toLowerCase()),
      })),
    ),
    ...["ChatGPT", "Perplexity", "Gemini", "Claude"].flatMap((p) =>
      ["worldwide", "india"].map((g) => ({ metric: `${p} (${g})`, row: row(p, row("Traffic from other AI")), values: people("ai_users", g, p) })),
    ),
  ];
  const results = checks.flatMap(({ metric, row: r, values, scale = 1 }) =>
    columns.flatMap((c) => {
      const cell = tracker[r][c.i]?.numberValue;
      const ours = values(c);
      if (cell === undefined || cell === null || ours === undefined) return [];
      const theirs = cell * scale;
      return [{ metric, kind: c.kind, period: c.name, tracker: Number(theirs.toFixed(2)), ours: Number(ours.toFixed(2)), exact: Math.abs(theirs - ours) <= (scale === 1 ? 0.001 : 0.0151) }];
    }),
  );
  for (const kind of ["30 days", "month"]) {
    console.log(`\n${kind === "month" ? "Calendar months, January to September 2026" : "30-day windows, by Saturday"}`);
    console.table(
      [...new Set(results.map((r) => r.metric))].flatMap((metric) => {
        const own = results.filter((r) => r.metric === metric && r.kind === kind);
        if (own.length === 0) return [];
        const wrong = own.filter((r) => !r.exact);
        return [{ metric, exact: `${own.length - wrong.length}/${own.length}`, differences: wrong.map((r) => `${r.period.slice(kind === "month" ? 0 : 5)}: ${r.tracker}→${r.ours}`).join("  ").slice(0, 130) }];
      }),
    );
  }

  const sheet = cells(PAGES_SHEET);
  const top = sheet.findIndex((r) => label(r, 1) === "Page");
  const pages = sheet[top].flatMap((c, i) => {
    if (!c?.numberValue) return [];
    const end = new Date(SERIAL_ZERO + c.numberValue * 86_400_000).toISOString().slice(0, 10);
    const pairs = sheet.slice(top + 1).flatMap((r) => {
      const page = label(r, 1);
      if (!page.startsWith("/")) return [];
      return [Math.abs((r[i]?.numberValue ?? 0) - (users.get(`selected_page_users|worldwide|${page}|${addDays(end, -6)}|${end}`) ?? 0))];
    });
    return [{ week_ending: end, exact: `${pairs.filter((d) => d === 0).length}/${pairs.length}`, largest_difference: Math.max(...pairs) }];
  });
  console.log("\nSelected pages, 7 days to Saturday");
  console.table(pages);
  writeJson("data/validation/tracker-comparison.json", { at: new Date().toISOString(), results, pages });
});
