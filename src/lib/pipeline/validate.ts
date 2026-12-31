import { addDays } from "../dates";
import { type Cell, header, schemaErrors, type Table } from "./datasets";
import type { Inputs } from "./build";
import { landingPageKey } from "./jobs";
import { GEOGRAPHY_KEYS, SECTION_KEYS } from "../client-metrics";
import { MAIN_PAGE_LISTS, TARGETED_LIST, trackerWindows } from "../main-page";
import { isBranded, rules } from "../rules";
import { pageKeywordKeys } from "./keyword-pages";

export type Check = { name: string; ok: boolean; detail: string };

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Offline checks on the built tables. Any failure blocks publication. */
export function validate(input: Inputs, tables: Table[]): Check[] {
  const checks: Check[] = [];
  const check = (name: string, problems: string[], good: string) =>
    checks.push({ name, ok: problems.length === 0, detail: problems.slice(0, 5).join("; ") || good });
  const rows = (name: string) => tables.find((t) => t.name === name)!.rows;
  const records = (name: string) => {
    const names = header(name);
    return rows(name).map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])) as Record<string, Cell>);
  };

  check("Schema, types and unique keys", tables.flatMap(schemaErrors), `${tables.length} tables`);

  // Every series that should exist on every day does.
  const gscDays = datesBetween(input.range.gsc.start, input.range.gsc.end);
  const ga4Days = datesBetween(input.range.ga4.start, input.range.ga4.end);
  const missingDays = (name: string, days: string[], series: (r: Record<string, Cell>) => string) => {
    const seen = new Map<string, Set<Cell>>();
    for (const r of records(name)) seen.set(series(r), (seen.get(series(r)) ?? new Set()).add(r.date));
    return [...seen].flatMap(([s, have]) => {
      const gone = days.filter((d) => !have.has(d));
      return gone.length ? [`${name} ${s}: ${gone.length} missing, first ${gone[0]}`] : [];
    });
  };
  check(
    "Daily coverage",
    [
      ...missingDays("gsc_daily", gscDays, (r) => `${r.geography} ${r.segment}`),
      ...missingDays("ga4_channel_daily", ga4Days, (r) => `${r.segment}`),
    ],
    `${gscDays.length} GSC days, ${ga4Days.length} GA4 days, no gaps`,
  );
  const range = (name: string, column: string, start: string, end: string) => {
    const outside = records(name).filter((r) => String(r[column]) < start || String(r[column]) > end).length;
    return outside ? [`${name}: ${outside} rows outside the planned dates`] : [];
  };
  check(
    "Rows inside planned dates",
    [
      ...range("keyword_daily", "date", input.range.gsc.start, input.range.gsc.end),
      ...["ga4_page_daily", "ai_daily", "chatgpt_page_daily"].flatMap((n) =>
        range(n, "date", input.range.ga4.start, input.range.ga4.end),
      ),
    ],
    "all",
  );

  // Search Console logic.
  const daily = new Map(records("gsc_daily").map((r) => [`${r.date}|${r.geography}|${r.segment}`, r]));
  const gscProblems: string[] = [];
  for (const d of gscDays) {
    const world = daily.get(`${d}|worldwide|all`)!;
    const india = daily.get(`${d}|india|all`)!;
    if (Number(india.clicks) > Number(world.clicks) || Number(india.impressions) > Number(world.impressions)) gscProblems.push(`${d}: India above worldwide`);
    // Undisclosed is a remainder, so a negative one would mean incompatible scopes. The schema check rejects it too.
    for (const g of ["india", "worldwide"]) {
      const u = daily.get(`${d}|${g}|undisclosed`)!;
      if (Number(u.clicks) < 0 || Number(u.impressions) < 0) gscProblems.push(`${d} ${g}: negative undisclosed remainder`);
    }
  }
  for (const r of [...records("gsc_daily"), ...records("keyword_daily")]) {
    if (Number(r.clicks) > Number(r.impressions)) gscProblems.push(`${r.date}: clicks above impressions`);
    if (r.position !== null && Number(r.position) < 1 && r.impressions !== 0) gscProblems.push(`${r.date}: position below 1`);
  }
  check("Search Console consistency", gscProblems, "India within worldwide; remainders never negative");

  const known = new Set(input.keywords.map((k) => k.key));
  check(
    "Only tracked keywords",
    [...new Set(records("keyword_daily").map((r) => String(r.keyword)))].filter((k) => !known.has(k)),
    `${known.size} tracked`,
  );
  const reviewed = input.gsc.get("gsc/brand-review")!.rows;
  check(
    "Brand rule agrees with Search Console",
    reviewed.filter((r) => !isBranded(r.keys[0])).map((r) => r.keys[0]),
    `${reviewed.length} matched queries`,
  );
  const limits: Record<string, number> = {
    keyword: rules.breakdownLimits.query,
    page: rules.breakdownLimits.page,
    device: rules.breakdownLimits.device,
    country: rules.breakdownLimits.country,
  };
  const sizes = new Map<string, number>();
  for (const r of records("gsc_breakdown_monthly")) {
    const key = `${r.month} ${r.dimension}`;
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  check(
    "Breakdown limits",
    [...sizes].filter(([key, n]) => n > limits[key.split(" ")[1]]).map(([key, n]) => `${key}: ${n}`),
    `${sizes.size} monthly tables`,
  );

  // GA4 logic.
  check(
    "GA4 data quality flags",
    [...input.ga4].flatMap(([id, r]) => Object.entries(r.flags).filter(([, on]) => on).map(([f]) => `${id}: ${f}`)),
    "no sampling, thresholding or (other) rows",
  );
  const ga4Problems: string[] = [];
  const channel = new Map(records("ga4_channel_daily").map((r) => [`${r.date}|${r.segment}`, Number(r.sessions)]));
  for (const d of ga4Days) {
    const [total, organic, direct, blog] = ["total", "organic_search", "direct", "organic_blog"].map((s) => channel.get(`${d}|${s}`)!);
    if (organic > total || direct > total) ga4Problems.push(`${d}: channel above total`);
    if (blog > organic) ga4Problems.push(`${d}: blog above organic`);
  }
  // Reported periods should sit at or slightly below the sum of their days.
  let widest = 0;
  for (const r of records("ga4_period").filter((x) => x.segment === "traffic")) {
    const sum = datesBetween(String(r.period_start), String(r.data_through)).reduce((a, d) => a + channel.get(`${d}|${r.item}`)!, 0);
    const gap = (sum - Number(r.value)) / Number(r.value);
    widest = Math.max(widest, Math.abs(gap));
    if (Math.abs(gap) > 0.05) ga4Problems.push(`${r.period_type} ${r.period_start} ${r.item}: daily sum differs by ${(gap * 100).toFixed(1)}%`);
  }
  check("GA4 consistency", ga4Problems, `period values within ${(widest * 100).toFixed(2)}% of daily sums`);

  const pages = new Set(records("ga4_page_daily").map((r) => landingPageKey(String(r.page))));
  check(
    "Selected pages",
    input.pages.filter((p) => !pages.has(landingPageKey(p))).map((p) => `${p} has no data`),
    `${pages.size} pages with data`,
  );
  if (input.client) checks.push(...validateClient(input, records));
  if (input.keywordPages) checks.push(...validateKeywordPages(input, records));
  return checks;
}

/** Checks on the client's own definitions: people cannot be added up, so the parts must still fit together. */
function validateClient(input: Inputs, records: (name: string) => Record<string, Cell>[]): Check[] {
  const { range } = input;
  const daily = records("client_daily");
  const period = records("client_period");
  const checks: Check[] = [];
  const check = (name: string, problems: string[], good: string) =>
    checks.push({ name, ok: problems.length === 0, detail: problems.slice(0, 5).join("; ") || good });

  check(
    "Client data quality flags",
    [...input.client!.ga4].flatMap(([id, r]) => Object.entries(r.flags).filter(([, on]) => on).map(([f]) => `${id}: ${f}`)),
    `${input.client!.ga4.size} reports, no sampling, thresholding or (other) rows`,
  );

  // Every definition, geography and item exists on every day and in every period it should.
  const dates = { ga4: datesBetween(range.ga4.start, range.ga4.end).length, gsc: datesBetween(range.gsc.start, range.gsc.end).length };
  const count = new Map<string, number>();
  for (const r of daily) count.set(`${r.definition}|${r.geography}|${r.item}`, (count.get(`${r.definition}|${r.geography}|${r.item}`) ?? 0) + 1);
  const coverage: string[] = [];
  for (const geography of GEOGRAPHY_KEYS) {
    const expect = (definition: string, items: readonly string[], days: number) => {
      for (const item of items) {
        const have = count.get(`${definition}|${geography}|${item}`) ?? 0;
        if (have !== days) coverage.push(`${definition} ${geography} ${item}: ${have} of ${days} days`);
      }
    };
    expect("acquisition_users", ["organic_search", "direct"], dates.ga4);
    expect("organic_section_users", SECTION_KEYS, dates.ga4);
    expect("gsc_clicks", geography === "worldwide" || geography === "india" ? ["client_branded"] : ["overall", "client_branded"], dates.gsc);
  }
  const perPeriod = new Map<string, Set<Cell>>();
  for (const r of period) {
    if (r.definition === "selected_page_users" || r.definition === "chatgpt_page_users") continue;
    const key = `${r.definition}|${r.item}|${r.period_type} ${r.period_start}`;
    perPeriod.set(key, (perPeriod.get(key) ?? new Set()).add(r.geography));
  }
  for (const [key, geographies] of perPeriod) if (geographies.size !== GEOGRAPHY_KEYS.length) coverage.push(`${key}: ${geographies.size} of ${GEOGRAPHY_KEYS.length} geographies`);
  check("Client coverage by day, period and geography", coverage, `${count.size} daily series, ${perPeriod.size} period values, all geographies present`);

  const problems: string[] = [];
  const overlap: Record<string, number> = {};
  const value = new Map(period.map((r) => [`${r.period_type}|${r.period_start}|${r.period_end}|${r.definition}|${r.geography}|${r.item}`, Number(r.value)]));
  for (const r of period) {
    const at = `${r.period_type}|${r.period_start}|${r.period_end}`;
    const world = value.get(`${at}|${r.definition}|worldwide|${r.item}`)!;
    if (Number(r.value) > world) problems.push(`${at} ${r.definition} ${r.geography} ${r.item}: above worldwide`);
    if (r.definition === "organic_section_users" && Number(r.value) > value.get(`${at}|acquisition_users|${r.geography}|organic_search`)!) problems.push(`${at} ${r.geography} ${r.item}: section above all organic`);
    if (r.geography === "worldwide" && r.definition === "acquisition_users") {
      const parts = GEOGRAPHY_KEYS.slice(1).reduce((a, g) => a + value.get(`${at}|${r.definition}|${g}|${r.item}`)!, 0);
      // Someone seen in two countries counts in both, so the parts may exceed the whole but never fall
      // short of it. The 2% allows for GA4 estimating large distinct counts.
      if (parts < world * 0.98) problems.push(`${at} ${r.item}: geographies add to ${parts}, worldwide is ${world}`);
      overlap[String(r.item)] = Math.max(overlap[String(r.item)] ?? 0, parts / world - 1);
    }
    if (r.period_type === "rolling_30" && datesBetween(String(r.period_start), String(r.period_end)).length !== 30) problems.push(`${at}: not 30 days`);
  }
  check("Client geographies and sections fit together", problems, `no geography above worldwide, no section above all organic; most people counted in two countries: ${Object.entries(overlap).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(", ")}`);

  const world = new Map(records("gsc_daily").filter((r) => r.segment === "all").map((r) => [`${r.date}|${r.geography}`, Number(r.clicks)]));
  const clicks = new Map(daily.filter((r) => r.definition === "gsc_clicks").map((r) => [`${r.date}|${r.geography}|${r.item}`, Number(r.value)]));
  const gsc: string[] = [];
  for (const date of datesBetween(range.gsc.start, range.gsc.end)) {
    const overall = (g: string) => world.get(`${date}|${g}`) ?? clicks.get(`${date}|${g}|overall`)!;
    for (const g of GEOGRAPHY_KEYS) if (clicks.get(`${date}|${g}|client_branded`)! > overall(g)) gsc.push(`${date} ${g}: branded above overall`);
    const parts = GEOGRAPHY_KEYS.slice(1).reduce((a, g) => a + overall(g), 0);
    if (parts !== overall("worldwide")) gsc.push(`${date}: geographies add to ${parts}, worldwide is ${overall("worldwide")}`);
  }
  check("Client search clicks fit together", gsc, "branded never above overall; geographies add up to worldwide exactly");
  return checks;
}

/**
 * Search Console never says when it cut a response short, so the page rows are checked against the
 * keyword rows collected separately: the same keyword-days must exist, and the pages of one keyword-day
 * can never add up to fewer appearances than the keyword itself had.
 */
export function pageDetailProblems(keywordRows: Record<string, Cell>[], pageRows: Record<string, Cell>[], tracked: Set<string>): string[] {
  const sums = new Map<string, { impressions: number; clicks: number }>();
  for (const r of pageRows) {
    const key = `${r.date} ${r.keyword}`;
    const s = sums.get(key) ?? { impressions: 0, clicks: 0 };
    s.impressions += Number(r.impressions);
    s.clicks += Number(r.clicks);
    sums.set(key, s);
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const r of keywordRows) {
    if (!tracked.has(String(r.keyword))) continue;
    const key = `${r.date} ${r.keyword}`;
    seen.add(key);
    const s = sums.get(key);
    if (!s) problems.push(`${key}: no page rows`);
    else if (s.impressions < Number(r.impressions) || s.clicks < Number(r.clicks)) problems.push(`${key}: pages add to less than the keyword`);
  }
  for (const key of sums.keys()) if (!seen.has(key)) problems.push(`${key}: page rows without a keyword row`);
  return problems;
}

function validateKeywordPages(input: Inputs, records: (name: string) => Record<string, Cell>[]): Check[] {
  const { gsc } = input.range;
  const keys = new Set(pageKeywordKeys(input.keywords));
  const pageRows = records("keyword_page_daily");
  const { spans, gsc: results } = input.keywordPages!;
  const list = (name: string, problems: string[], good: string): Check => ({ name, ok: problems.length === 0, detail: problems.length ? `${problems.length}: ${problems.slice(0, 5).join("; ")}` : good });
  const largest = Math.max(...[...results.values()].map((r) => r.returned));
  const covered = spans[0].start === gsc.start && spans.at(-1)!.end === gsc.end ? [] : [`page detail covers ${spans[0].start} to ${spans.at(-1)!.end}, keywords ${gsc.start} to ${gsc.end}`];
  const tracker = records("keyword_tracker");
  const windows = { rolling_30: trackerWindows("rolling_30", gsc), week_thu_wed: trackerWindows("week_thu_wed", gsc) };
  const targeted = input.keywords.filter((k) => k.lists.includes(TARGETED_LIST)).length;
  const expected = windows.rolling_30.length * input.keywords.filter((k) => k.lists.some((l) => MAIN_PAGE_LISTS.includes(l))).length + windows.week_thu_wed.length * targeted;
  const wrong = tracker.filter((r) => (r.period_type === "rolling_30" ? datesBetween(String(r.period_start), String(r.period_end)).length !== 30 : datesBetween(String(r.period_start), String(r.period_end)).length !== 7));
  return [
    list("Page detail is complete", [...covered, ...pageDetailProblems(records("keyword_daily"), pageRows, keys)], `${pageRows.length} rows agree with every keyword-day; largest response ${largest} rows`),
    list("Keyword tracker windows", [...(tracker.length === expected ? [] : [`${tracker.length} rows, expected ${expected}`]), ...wrong.map((r) => `${r.period_type} ${r.period_start}`)], `${windows.rolling_30.length} thirty-day and ${windows.week_thu_wed.length} Thursday-Wednesday windows, every keyword in each`),
  ];
}
