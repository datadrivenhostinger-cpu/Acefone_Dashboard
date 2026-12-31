import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import Module from "node:module";
import { test } from "node:test";
import { type ReactElement, Suspense } from "react";
import type { RunReports, Saved } from "../src/lib/custom-periods/core";
import { NAV } from "../src/lib/dashboard/nav";
import { PAGE_SOURCES, SOURCES } from "../src/lib/dashboard/sources";
import { addDays } from "../src/lib/dates";

// Pages run here without a Next.js server, so the two request-only modules are replaced.
const STUBS: Record<string, unknown> = { "server-only": {}, "next/server": { connection: async () => {} } };
const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const original = loader._load;
loader._load = (name, ...rest) => (Object.hasOwn(STUBS, name) ? STUBS[name] : original(name, ...rest));

type Props = Record<string, unknown>;
type Page = (props: { params: Promise<Record<string, string>>; searchParams: Promise<Record<string, string>> }) => ReactElement<Props>;
const PAGES: Record<string, () => Promise<{ default: unknown }>> = {
  "/keywords/[list]": () => import("../src/app/keywords/[list]/page"),
  "/traffic/search-metrics": () => import("../src/app/traffic/search-metrics/page"),
  "/traffic/organic": () => import("../src/app/traffic/organic/page"),
  "/traffic/direct": () => import("../src/app/traffic/direct/page"),
  "/traffic/selected-pages": () => import("../src/app/traffic/selected-pages/page"),
  "/visibility/ai-search": () => import("../src/app/visibility/ai-search/page"),
};
const load = async (path: string) => (await PAGES[path]()).default as Page;

/** Browser components, and ones whose props are what the tests check. They are recorded, not opened. */
const LEAVES = new Set(["KpiCards", "TrendChart", "Insights", "DataTable", "GainLoss", "Donut", "SplitBar", "Tabs", "QuerySelect", "QuerySegmented", "DateMenu", "RefreshButton", "DownloadMenu", "SourceMenu", "DownloadSoonMenu", "Icon", "RankingGrid", "KeywordTable", "KeywordMoves", "AllKeywords"]);
type Found = { parts: { name: string; props: Props }[]; text: string };

/** When set, loading states inside a page are recorded here. */
let fallbacks: Found | null = null;
async function open(node: unknown, found: Found): Promise<Found> {
  if (typeof node === "string" || typeof node === "number") found.text += ` ${node}`;
  else if (Array.isArray(node)) for (const child of node) await open(child, found);
  else if (node && typeof node === "object" && "props" in node) {
    const { type, props } = node as ReactElement<Props>;
    if (fallbacks && found !== fallbacks && (type as unknown) === Suspense && props.children && (props.fallback as ReactElement<Props>)?.props?.title === undefined) await open(props.fallback, fallbacks);
    if (typeof type !== "function") await open(props.children, found);
    else if (LEAVES.has(type.name)) {
      found.parts.push({ name: type.name, props });
      found.text += ` ${JSON.stringify(props)}`;
    } else if (type.name === "DownloadProvider") await open(props.children, found);
    else await open(await (type as (p: Props) => unknown)(props), found);
  }
  return found;
}
const render = async (path: string, query: Record<string, string> = {}, params: Record<string, string> = {}) =>
  open((await load(path))({ params: Promise.resolve(params), searchParams: Promise.resolve(query) }), { parts: [], text: "" });
const named = (found: Found, name: string) => found.parts.filter((p) => p.name === name).map((p) => p.props);
type Card = { label: string; value: number | null; previous?: number | null; note?: string; valueOnly?: boolean };
const cards = (found: Found) => named(found, "KpiCards").flatMap((p) => p.items as Card[]);
const metrics = (found: Found) => named(found, "TrendChart").flatMap((p) => (p.metrics as { label: string }[]).map((m) => m.label));

const data = { skip: existsSync("snapshots/manifest.json") ? false : "needs a built snapshot" };
const FOUR = ["ChatGPT", "Perplexity", "Claude", "Gemini"];
const GEOS = ["worldwide", "india", "united_states", "united_kingdom", "others"];
const DAYS = { range: "custom", from: "2026-10-03", to: "2026-10-19" };

test("no page reads the address outside Suspense", async () => {
  for (const path of Object.keys(PAGES)) {
    const unread = new Proxy(Promise.resolve({}), {
      get: (_, key) => assert.fail(`${path} read ${String(key)} of its address`),
    });
    const element = (await load(path))({ params: unread, searchParams: unread });
    assert.equal(element.type, Suspense, path);
    assert.ok(element.props.fallback, `${path} has a loading state`);
  }
});

test("unknown keyword lists are still not found", async () => {
  for (const list of ["nope", "toString"]) await assert.rejects(render("/keywords/[list]", {}, { list }), /NEXT_HTTP_ERROR_FALLBACK;404/);
});

test("all five keyword pages share eight cards, weekly report trends and lazy lists", data, async () => {
  for (const list of ["targeted", "cloud-telephony", "ai-voice-agent", "dialer", "contact-center"]) {
    const found = await render("/keywords/[list]", {}, { list });
    const [grid] = named(found, "RankingGrid");
    assert.equal((grid.cards as unknown[]).length, 8);
    assert.equal(named(found, "KpiCards").length, 0);
    const [chart] = named(found, "TrendChart") as { data?: unknown; compare: string[]; metrics: { key: string; format: string }[]; reports: { buckets: { days: number; end: string }[] } }[];
    assert.equal(chart.data, undefined, "no daily or calendar points are mixed in");
    assert.deepEqual(chart.metrics.map((m) => m.key), ["position1", "position2to3", "position4to10", "page1", "page2to3", "page4to10", "notRanking"]);
    assert.ok(chart.metrics.every((m) => m.format === "count"));
    assert.deepEqual(chart.compare, ["page1", "page2to3", "page4to10", "notRanking"]);
    const weekday = list === "targeted" ? 3 : 6;
    assert.ok(chart.reports.buckets.length >= 13 && chart.reports.buckets.every((b) => b.days === (list === "targeted" ? 7 : 30) && new Date(b.end).getUTCDay() === weekday));
    // Only the first rows come with the page. The rest is fetched on demand.
    assert.ok((named(found, "KeywordTable")[0].rows as unknown[]).length <= 10);
    assert.equal(named(found, "AllKeywords")[0].rows, undefined);
    assert.doesNotMatch(found.text, /clicks|impressions"|CTR|click-through/i);
  }
});

test("Search Metrics shows four figures, one chart and a summary, and no tables", data, async () => {
  const found = await render("/traffic/search-metrics", { tab: "pages", month: "2026-10-01" });
  assert.deepEqual(cards(found).map((c) => c.label), ["Search clicks", "Search impressions", "Click-through rate", "Average Google position"]);
  assert.deepEqual([named(found, "TrendChart").length, named(found, "Insights").length], [1, 1]);
  assert.deepEqual([named(found, "DataTable").length, named(found, "Tabs").length], [0, 0]);
});

test("Organic Traffic has no tables or branded search in any section", data, async () => {
  const labels: Record<string, string> = { overview: "Organic Traffic", home: "Organic Homepage Traffic", blog: "Organic Blog Traffic", products: "Organic Products Traffic", solutions: "Organic Solutions Traffic" };
  for (const geo of GEOS) {
    for (const [section, label] of Object.entries(labels)) {
      const found = await render("/traffic/organic", { geo, section });
      assert.equal(cards(found)[0].label, label);
      assert.ok(cards(found)[0].value !== null);
      assert.deepEqual((named(found, "Tabs")[0].options as { label: string }[]).map((o) => o.label), ["Overview", "Home Page", "Blog", "Products", "Solutions"]);
      assert.deepEqual([named(found, "TrendChart").length, named(found, "Insights").length], [1, 1]);
      for (const gone of ["DataTable", "Donut", "SplitBar"]) assert.equal(named(found, gone).length, 0, gone);
      assert.doesNotMatch(found.text, /mention Acefone|branded|visitor|sessions/i);
    }
  }
});

test("Direct Traffic keeps its cards, chart and summary only", data, async () => {
  const found = await render("/traffic/direct");
  assert.deepEqual(cards(found).map((c) => c.label), ["Direct Traffic", "Growth", "Direct Traffic Worldwide"]);
  assert.deepEqual(metrics(found), ["Direct Traffic", "Organic Traffic"]);
  assert.deepEqual([named(found, "DataTable").length, named(found, "Insights").length], [0, 1]);
  assert.doesNotMatch(found.text, /visitor|sessions/i);
});

test("AI Search Traffic is four platforms without growth, totals or Copilot", data, async () => {
  for (const query of [...GEOS.map((geo) => ({ geo })), DAYS, { range: "client-30" }, { range: "this-month" }]) {
    const found = await render("/visibility/ai-search", query);
    const shown = cards(found);
    assert.deepEqual(shown.map((c) => c.label), FOUR);
    assert.ok(shown.every((c) => c.valueOnly && c.previous === undefined && c.note === undefined));
    assert.ok(shown.every((c) => (c.value === null) === (query === DAYS)), "a total that cannot be fetched is N/A, never zero");
    assert.deepEqual(metrics(found), FOUR);
    for (const gone of ["DataTable", "Donut", "Insights"]) assert.equal(named(found, gone).length, 0, gone);
    assert.doesNotMatch(found.text, /copilot|growth|compared with|visitor|%/i);
  }
});

test("Selected Pages keeps its table and both measures", data, async () => {
  const people = await render("/traffic/selected-pages");
  assert.equal(named(people, "DataTable").length, 1);
  assert.match(people.text, /Organic Traffic over time/);
  assert.doesNotMatch(people.text, /organic visitor/i);
  const visits = await render("/traffic/selected-pages", { metric: "visits" });
  assert.equal(cards(visits)[0].label, "Organic visits");
  assert.equal(named(visits, "DataTable").length, 1);
});

type Shown = { found: Found; waiting: Found };
/** The first paint (placeholders) and the finished page, with Google replaced. */
async function custom(run: RunReports, path: string, query: Record<string, string>): Promise<Shown & { requests: number }> {
  let requests = 0;
  const { replaceAdapters } = await import("../src/lib/dashboard/data");
  const saved = new Map<string, Saved>();
  replaceAdapters({
    property: () => "properties/1",
    store: { get: async (k) => saved.get(k) ?? null, put: async (s) => void saved.set(s.key, s) },
    run: async (list, label) => {
      requests += 1;
      return run(list, label);
    },
  });
  const waiting: Found = { parts: [], text: "" };
  fallbacks = waiting;
  try {
    const found = await render(path, query);
    return { found, waiting, requests };
  } finally {
    fallbacks = null;
  }
}
/** Nobody at all: every total is a confirmed zero. */
const nobody: RunReports = async (list) => list.map(() => ({ rowCount: 0, metadata: {} }));

test("custom dates show placeholders, then exact totals, without a warning", data, async () => {
  // Days with traffic make zero implausible, so the fake answers with the busiest day of each series.
  const { loadPeople } = await import("../src/lib/dashboard/data");
  const people = await loadPeople("ai_users");
  const peak = (geo: string, item: string, start: string, end: string) => {
    let most = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) most = Math.max(most, people.value("ai_users", geo, item, { start: d, end: d }) ?? 0);
    return most;
  };
  const run: RunReports = async (list) =>
    list.map((r) => {
      const byCountry = r.dimensions!.some((d) => d.name === "country");
      const others = JSON.stringify(r.dimensionFilter).includes("notExpression");
      const places = byCountry ? [["India", "india"], ["United States", "united_states"], ["United Kingdom", "united_kingdom"]] : [["", others ? "others" : "worldwide"]];
      const { startDate, endDate } = r.dateRanges![0];
      const rows = places.flatMap(([name, geo]) =>
        ["ChatGPT", "Perplexity", "Gemini", "Claude", "Copilot"].map((p) => ({ dimensionValues: [...(byCountry ? [{ value: name }] : []), { value: `${p.toLowerCase()} / referral` }], metricValues: [{ value: String(peak(geo, p, startDate!, endDate!)) }] })),
      );
      return { rows, rowCount: rows.length, metadata: {} };
    });
  for (const geo of GEOS) {
    const { found, waiting, requests } = await custom(run, "/visibility/ai-search", { ...DAYS, geo });
    assert.equal(requests, 1);
    assert.equal(named(waiting, "KpiCards")[0].loading, true);
    assert.equal(named(waiting, "TrendChart").length, 0, "the chart does not wait");
    assert.deepEqual(cards(found).map((c) => [c.label, c.value]), FOUR.map((p) => [p, peak(geo, p, DAYS.from, DAYS.to)]));
    assert.doesNotMatch(found.text, /could not be|not available|copilot/i);
  }
});

test("each GA4 page names a failure in plain words and keeps its chart", data, async () => {
  const { RetrievalError } = await import("../src/lib/custom-periods/core");
  for (const path of ["/traffic/organic", "/traffic/direct", "/traffic/selected-pages", "/visibility/ai-search"]) {
    for (const [problem, words] of [["signin", /needs to be renewed/], ["quota", /request limit/], ["network", /could not be reached/]] as const) {
      const { found } = await custom(async () => Promise.reject(new RetrievalError(problem, "ya29.secret invalid_grant")), path, DAYS);
      assert.match(found.text, words);
      assert.doesNotMatch(found.text, /ya29|invalid_grant|oauth|token|npm run/i);
      assert.equal(named(found, "TrendChart").length, 1);
      assert.equal(cards(found)[0].value, null);
    }
  }
});

test("impossible totals are refused, stored periods and visits never ask Google", data, async () => {
  const { found } = await custom(nobody, "/traffic/organic", DAYS);
  assert.match(found.text, /did not pass our checks/);
  assert.equal(cards(found)[0].value, null);
  for (const [path, query] of [
    ["/traffic/organic", {}],
    ["/traffic/direct", { range: "custom", from: "2026-11-01", to: "2026-11-30" }],
    ["/visibility/ai-search", { range: "custom", from: "2026-11-27", to: "2026-12-26" }],
    ["/visibility/ai-search", { range: "custom", from: "2026-12-01", to: "2026-12-01" }],
    ["/traffic/selected-pages", { ...DAYS, metric: "visits" }],
    ["/traffic/search-metrics", DAYS],
  ] as [string, Record<string, string>][]) {
    const { requests, waiting } = await custom(nobody, path, query);
    assert.deepEqual([requests, waiting.parts.length], [0, 0], `${path} ${JSON.stringify(query)}`);
  }
});

test("every active page names its real source and offers the download menu", data, async () => {
  const pages = NAV.flatMap((group) => group.items.map((item) => item.href));
  assert.deepEqual([...pages].sort(), Object.keys(PAGE_SOURCES).sort());
  for (const href of pages) {
    const list = href.match(/^\/keywords\/(.+)/)?.[1];
    const found = await render(list ? "/keywords/[list]" : href, {}, list ? { list } : {});
    const [menu, ...more] = named(found, "SourceMenu");
    assert.equal(more.length, 0);
    assert.equal(menu.active, PAGE_SOURCES[href][0], href);
    assert.equal(named(found, "DownloadSoonMenu").length, 1, href);
    assert.equal(named(found, "DownloadMenu").length, 0, href);
  }
});

test("only Search Console and GA4 are connected, and each stays on its own pages", () => {
  assert.deepEqual(Object.entries(SOURCES).filter(([, s]) => s.connected).map(([id]) => id), ["gsc", "ga4"]);
  for (const [path, sources] of Object.entries(PAGE_SOURCES)) {
    const search = path.startsWith("/keywords/") || path === "/traffic/search-metrics";
    assert.deepEqual(sources, search ? ["gsc", "semrush", "ahrefs"] : ["ga4"], path);
  }
});
