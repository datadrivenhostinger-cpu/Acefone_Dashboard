import { addDays } from "../dates";
import { aggregateGsc, change, type GscValues, type Num, positionImprovement, ratio } from "../metrics";
import { crossesNewYear, ga4Date, ga4PeriodStart, type Period, periodsIn, type PeriodType, sunSatWeeks } from "../periods";
import type { TrackedKeyword } from "../references";
import { PLATFORMS, platformOf, rules } from "../rules";
import { buildClient, buildClientReport, type ClientInputs } from "./client";
import type { Cell, Table } from "./datasets";
import type { Ga4Result, GscResult } from "./fetch";
import { buildKeywordPages, buildKeywordTracker, type KeywordPageInputs } from "./keyword-pages";
import { BREAKDOWNS, GSC_SCOPES, GSC_SEGMENTS, landingPageKey } from "./jobs";

export type Inputs = {
  gsc: Map<string, GscResult>;
  ga4: Map<string, Ga4Result>;
  range: { gsc: { start: string; end: string }; ga4: { start: string; end: string } };
  keywords: TrackedKeyword[];
  pages: string[];
  /** The client's own definitions, once collected. */
  client?: ClientInputs;
  /** Page detail for the keyword categories, once collected. */
  keywordPages?: KeywordPageInputs;
};

const WORLD = "worldwide";
const round = (value: Num, digits: number): Num => (value === null ? null : Number(value.toFixed(digits)));
const TYPES: PeriodType[] = ["week", "month", "week_sun_sat"];
/** Sunday-Saturday weeks exist to compare with older GA4 reports, so only whole ones are kept. */
const listPeriods = (type: PeriodType, start: string, end: string) =>
  type === "week_sun_sat" ? sunSatWeeks(start, end) : periodsIn(type, start, end);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const DEFINITIONS: [string, string][] = [
  ["gsc_segment_all", "All web-search clicks and impressions Search Console reports for the geography"],
  ["gsc_segment_undisclosed", "all minus branded minus non_branded: queries Google withholds. Not non-branded. No position is available"],
  ["gsc_breakdown_monthly", "Worldwide whole-month top rows, ranked by clicks, then impressions, then name. Not a full list, and not valid for custom date ranges"],
  ["keyword_daily", "India only. A missing keyword-day means Search Console returned no data, not zero"],
  ["ctr", "Total clicks divided by total impressions"],
  ["position", "Average position weighted by impressions. Lower is better"],
  ["position_improvement", "Previous position minus current position. Positive is better"],
  ["ga4_period", "Weekly and monthly values reported by GA4 for the whole period. Daily rows can add up to slightly more"],
  ["organic_sessions", "GA4 sessions with session default channel group Organic Search"],
  ["organic_blog", "Organic Search sessions landing on /blog or below /blog/"],
  ["selected_page_scope", `Landing-page metrics count only host ${rules.siteHost}`],
  ["first_visit_organic_users", "Legacy metric: GA4 totalUsers whose first-ever visit had medium organic, by landing page. Never add across pages or periods"],
  ["first_visit_chatgpt_users", `Legacy metric: GA4 totalUsers first acquired from ChatGPT, host ${rules.siteHost}. Never add across periods`],
  ["ai_sessions", "GA4 sessions whose source is an AI assistant. Visits that arrive without a source cannot be identified"],
  ["ai_share", "Identifiable AI sessions divided by total sessions"],
  ["periods", "week runs Monday to Sunday; week_sun_sat runs Sunday to Saturday to match older GA4 reports; months are calendar months. Partial periods show no change figures"],
  ["not_available", "N/A means the source returned no data or there is nothing to compare with"],
];

export function buildRaw(input: Inputs, fetchedAt: string): Table[] {
  const gsc = (id: string) => input.gsc.get(`gsc/${id}`)!.rows;
  const ga4 = (id: string) => input.ga4.get(`ga4/${id}`)!.rows;
  /** Period rows; for Sunday-Saturday weeks, the split New Year week is replaced by its direct report. */
  const ga4Periods = (name: string, type: PeriodType) => {
    const rows = ga4(`${name}-${type}`).map((r) => ({ start: ga4PeriodStart(type, r.d[0]), d: r.d, v: r.v }));
    if (type !== "week_sun_sat") return rows;
    const split = sunSatWeeks(input.range.ga4.start, input.range.ga4.end).filter(crossesNewYear).map((w) => w.start);
    return [
      ...rows.filter((r) => !split.includes(r.start)),
      ...split.flatMap((start) => ga4(`${name}-${type}-${start}`).map((r) => ({ start, d: ["", ...r.d], v: r.v }))),
    ];
  };

  const gscDaily: Cell[][] = [];
  for (const scope of GSC_SCOPES) {
    const [all, branded, other] = GSC_SEGMENTS.map((s) => new Map(gsc(`daily-${scope}-${s}`).map((r) => [r.keys[0], r])));
    for (const [date, total] of all) {
      const zero = { clicks: 0, impressions: 0 };
      const b = branded.get(date);
      const n = other.get(date);
      gscDaily.push([date, scope, "all", total.clicks, total.impressions, round(total.position, 4)]);
      if (b) gscDaily.push([date, scope, "branded", b.clicks, b.impressions, round(b.position, 4)]);
      if (n) gscDaily.push([date, scope, "non_branded", n.clicks, n.impressions, round(n.position, 4)]);
      gscDaily.push([
        date,
        scope,
        "undisclosed",
        total.clicks - (b ?? zero).clicks - (n ?? zero).clicks,
        total.impressions - (b ?? zero).impressions - (n ?? zero).impressions,
        null,
      ]);
    }
  }

  const keywordDaily: Cell[][] = [...input.gsc]
    .filter(([id]) => id.startsWith("gsc/keywords-"))
    .flatMap(([, result]) => result.rows)
    .map((r) => [r.keys[0], "india", r.keys[1], r.clicks, r.impressions, round(r.position, 4)]);

  const breakdown: Cell[][] = periodsIn("month", input.range.gsc.start, input.range.gsc.end).flatMap((month) =>
    BREAKDOWNS.flatMap((dimension) =>
      gsc(`top-${dimension}-${month.start.slice(0, 7)}`).map((r, i): Cell[] => [
        month.start,
        month.dataEnd,
        WORLD,
        dimension === "query" ? "keyword" : dimension,
        i + 1,
        r.keys[0],
        r.clicks,
        r.impressions,
        round(r.position, 4),
      ]),
    ),
  );

  const segmentOf = (channel: string) => (channel === "Direct" ? "direct" : "organic_search");
  const channelDaily: Cell[][] = [
    ...ga4("total-day").map((r): Cell[] => [ga4Date(r.d[0]), WORLD, "total", r.v]),
    ...ga4("channels-day").map((r): Cell[] => [ga4Date(r.d[0]), WORLD, segmentOf(r.d[1]), r.v]),
    ...ga4("blog-day").map((r): Cell[] => [ga4Date(r.d[0]), WORLD, "organic_blog", r.v]),
  ];

  // Sheet spelling ("/apps/") for each GA4 landing page ("/apps").
  const pageName = new Map(input.pages.map((p) => [landingPageKey(p), p]));
  const named = (value: string) => pageName.get(landingPageKey(value))!;
  const pageDaily: Cell[][] = ga4("pages-day").map((r) => [ga4Date(r.d[0]), WORLD, named(r.d[1]), r.v]);
  const landing = (value: string) => value || "(empty)";
  const aiDaily: Cell[][] = ga4("ai-day").map((r) => [ga4Date(r.d[0]), WORLD, platformOf(r.d[1])!, r.d[1], r.d[2], r.v]);
  const chatgptDaily: Cell[][] = ga4("chatgpt-pages-day").map((r) => [ga4Date(r.d[0]), WORLD, landing(r.d[1]), r.v]);

  const periodRows: Cell[][] = TYPES.flatMap((type) => {
    const periods = new Map(listPeriods(type, input.range.ga4.start, input.range.ga4.end).map((p) => [p.start, p]));
    const row = (start: string, segment: string, item: string, metric: string, v: number): Cell[] => {
      const p = periods.get(start);
      if (!p) throw new Error(`GA4 returned period ${start}, which is outside the plan.`);
      return [type, p.start, p.end, p.dataEnd, WORLD, segment, item, metric, v];
    };
    const platforms = new Map<string, number>();
    for (const r of ga4Periods("ai", type)) {
      const key = `${r.start}|${platformOf(r.d[1])}`;
      platforms.set(key, (platforms.get(key) ?? 0) + r.v);
    }
    return [
      ...ga4Periods("total", type).map((r) => row(r.start, "traffic", "total", "sessions", r.v)),
      ...ga4Periods("channels", type).map((r) => row(r.start, "traffic", segmentOf(r.d[1]), "sessions", r.v)),
      ...ga4Periods("blog", type).map((r) => row(r.start, "traffic", "organic_blog", "sessions", r.v)),
      ...ga4Periods("pages", type).map((r) => row(r.start, "selected_page", named(r.d[1]), "organic_sessions", r.v)),
      ...ga4Periods("page-users", type).map((r) => row(r.start, "selected_page", named(r.d[1]), "first_visit_organic_users", r.v)),
      ...ga4Periods("ai-total", type).map((r) => row(r.start, "ai", "all_platforms", "sessions", r.v)),
      ...[...platforms].map(([key, v]) => row(key.split("|")[0], "ai", key.split("|")[1], "sessions", v)),
      ...ga4Periods("chatgpt-pages", type).map((r) => row(r.start, "chatgpt_landing_page", landing(r.d[1]), "sessions", r.v)),
      ...ga4Periods("chatgpt-users", type).map((r) => row(r.start, "chatgpt", "all_pages", "first_visit_chatgpt_users", r.v)),
    ];
  });

  const meta = (item: string, value: string): Cell[] => ["metadata", item, value, item];
  const config: Cell[][] = [
    ...input.keywords.flatMap((k) => k.lists.map((list): Cell[] => ["keyword", list, k.originals[0], k.key])),
    ...input.pages.map((p): Cell[] => ["page", "Selected Pages", p, landingPageKey(p)]),
    ["rule", "Branded queries", rules.brandPattern, "brandPattern"],
    ["rule", "Blog landing pages", rules.blogPattern, "blogPattern"],
    ...PLATFORMS.map((p): Cell[] => ["rule", "AI platform source", rules.aiPlatforms[p], p]),
    ...DEFINITIONS.map(([name, text]): Cell[] => ["definition", name, text, name]),
    meta("gsc_first_date", input.range.gsc.start),
    meta("gsc_last_final_date", input.range.gsc.end),
    meta("gsc_time_zone", "America/Los_Angeles"),
    meta("ga4_first_date", input.range.ga4.start),
    meta("ga4_last_processed_date", input.range.ga4.end),
    meta("ga4_time_zone", "Asia/Calcutta"),
    meta("retrieved_at", fetchedAt),
  ];

  const sorted = (name: string, rows: Cell[][], columns: number[]): Table => ({
    name,
    rows: rows.sort((a, b) => columns.reduce((d, i) => d || byText(String(a[i]), String(b[i])), 0)),
  });
  return [
    sorted("gsc_daily", gscDaily, [0, 1, 2]),
    sorted("keyword_daily", keywordDaily, [0, 2]),
    ...(input.keywordPages ? [buildKeywordPages(input.keywordPages, input.keywords)] : []),
    { name: "gsc_breakdown_monthly", rows: breakdown },
    sorted("ga4_channel_daily", channelDaily, [0, 2]),
    sorted("ga4_page_daily", pageDaily, [0, 2]),
    sorted("ai_daily", aiDaily, [0, 2, 3, 4]),
    sorted("chatgpt_page_daily", chatgptDaily, [0, 2]),
    sorted("ga4_period", periodRows, [1, 0, 5, 7, 6]),
    ...(input.client ? buildClient(input.client, input.pages) : []),
    { name: "config_lists", rows: config },
  ];
}

type GscDay = { clicks: number; impressions: number; position: Num };

/** Sums daily rows per period and series. Search Console clicks and impressions are additive across days. */
function gscSeries(rows: { date: string; series: string; day: GscDay }[], periods: Period[]) {
  const byDate = new Map<string, { series: string; day: GscDay }[]>();
  for (const r of rows) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
  const out = new Map<string, GscValues>();
  for (const p of periods) {
    const groups = new Map<string, GscDay[]>();
    for (let d = p.start; d <= p.dataEnd; d = addDays(d, 1)) {
      for (const { series, day } of byDate.get(d) ?? []) groups.set(series, [...(groups.get(series) ?? []), day]);
    }
    for (const [series, days] of groups) out.set(`${p.type}|${p.start}|${series}`, aggregateGsc(days));
  }
  return out;
}

const NONE: GscValues = { clicks: null, impressions: null, ctr: null, position: null };

export function buildReport(input: Inputs, raw: Table[]): Table[] {
  const table = (name: string) => raw.find((t) => t.name === name)!.rows;
  const gscPeriods = TYPES.flatMap((t) => listPeriods(t, input.range.gsc.start, input.range.gsc.end));
  const ga4Periods = TYPES.flatMap((t) => listPeriods(t, input.range.ga4.start, input.range.ga4.end));
  const previousOf = (periods: Period[]) => {
    const last = new Map<PeriodType, Period>();
    return new Map(periods.map((p) => {
      const before = last.get(p.type) ?? null;
      last.set(p.type, p);
      return [p, before] as const;
    }));
  };
  const lead = (p: Period): Cell[] => [p.type, p.start, p.end, p.dataEnd, p.status];
  /** A partial period is not comparable with a whole one, so it gets no change figures. */
  const delta = (p: Period, now: Num, before: Num) =>
    p.status === "partial" ? { absolute: null, percent: null } : change(now, before);

  const summary: Cell[][] = [];
  const keywordTable: Cell[][] = [];
  const pagesTable: Cell[][] = [];
  const ai: Cell[][] = [];

  // Search Console: overall, brand split and keyword lists.
  const overall = gscSeries(
    table("gsc_daily").map((r) => ({
      date: r[0] as string,
      series: `${r[1]}|${r[2]}`,
      day: { clicks: r[3] as number, impressions: r[4] as number, position: r[5] as Num },
    })),
    gscPeriods,
  );
  const lists = new Map(input.keywords.map((k) => [k.key, k.lists]));
  const keywordDays = table("keyword_daily").map((r) => ({
    date: r[0] as string,
    keyword: r[2] as string,
    day: { clicks: r[3] as number, impressions: r[4] as number, position: r[5] as Num },
  }));
  const perKeyword = gscSeries(keywordDays.map((r) => ({ ...r, series: r.keyword })), gscPeriods);
  const perList = gscSeries(
    keywordDays.flatMap((r) => lists.get(r.keyword)!.map((list) => ({ ...r, series: `india|keyword_list: ${list}` }))),
    gscPeriods,
  );
  const listNames = [...new Set(input.keywords.flatMap((k) => k.lists))].map((l) => `india|keyword_list: ${l}`);
  const segments = GSC_SCOPES.flatMap((s) => [...GSC_SEGMENTS, "undisclosed"].map((x) => `${s}|${x}`));

  for (const [p, before] of previousOf(gscPeriods)) {
    for (const series of [...segments, ...listNames]) {
      const from = series.includes("keyword_list") ? perList : overall;
      const now = from.get(`${p.type}|${p.start}|${series}`) ?? NONE;
      const old = (before && from.get(`${before.type}|${before.start}|${series}`)) || NONE;
      const [geography, segment] = series.split("|");
      for (const metric of ["clicks", "impressions", "ctr", "position"] as const) {
        if (metric === "position" && segment === "undisclosed") continue;
        const digits = metric === "ctr" ? 6 : 4;
        const d = delta(p, now[metric], old[metric]);
        const isPosition = metric === "position";
        summary.push([
          ...lead(p),
          "gsc",
          geography,
          segment,
          isPosition ? "average_position" : metric,
          round(now[metric], digits),
          round(old[metric], digits),
          round(d.absolute, digits),
          round(d.percent, 6),
          isPosition && p.status === "complete" ? round(positionImprovement(now[metric], old[metric]), 4) : null,
        ]);
      }
    }
    for (const k of input.keywords) {
      const now = perKeyword.get(`${p.type}|${p.start}|${k.key}`) ?? NONE;
      const old = (before && perKeyword.get(`${before.type}|${before.start}|${k.key}`)) || NONE;
      const clicks = delta(p, now.clicks, old.clicks);
      const impressions = delta(p, now.impressions, old.impressions);
      keywordTable.push([
        ...lead(p),
        "india",
        k.originals[0],
        k.lists.join("; "),
        now.clicks,
        old.clicks,
        clicks.absolute,
        round(clicks.percent, 6),
        now.impressions,
        old.impressions,
        impressions.absolute,
        round(impressions.percent, 6),
        round(now.ctr, 6),
        round(old.ctr, 6),
        round(now.position, 4),
        round(old.position, 4),
        p.status === "complete" ? round(positionImprovement(now.position, old.position), 4) : null,
      ]);
    }
  }

  // GA4: whole-period values as GA4 reports them.
  const ga4 = new Map<string, number>();
  const landingPages = new Map<string, Set<string>>();
  for (const r of table("ga4_period")) {
    ga4.set([r[0], r[1], r[5], r[6], r[7]].join("|"), r[8] as number);
    if (r[5] === "chatgpt_landing_page") {
      const at = `${r[0]}|${r[1]}`;
      landingPages.set(at, (landingPages.get(at) ?? new Set()).add(r[6] as string));
    }
  }
  for (const [p, before] of previousOf(ga4Periods)) {
    // The reports are unthresholded and unsampled, so a missing row is a true zero.
    const at = (period: Period | null, key: string): Num =>
      period ? (ga4.get(`${period.type}|${period.start}|${key}`) ?? 0) : null;
    const compare = (now: Num, old: Num, digits = 0): Cell[] => {
      const d = delta(p, now, old);
      return [round(now, digits), round(old, digits), round(d.absolute, digits), round(d.percent, 6)];
    };
    const pair = (key: string) => compare(at(p, key), at(before, key));
    for (const item of ["total", "organic_search", "direct", "organic_blog"]) {
      summary.push([...lead(p), "ga4", WORLD, item, "sessions", ...pair(`traffic|${item}|sessions`), null]);
    }
    const share = (period: Period | null) =>
      ratio(at(period, "ai|all_platforms|sessions"), at(period, "traffic|total|sessions"));
    const aiTotal = pair("ai|all_platforms|sessions");
    const aiShare = compare(share(p), share(before), 6);
    summary.push([...lead(p), "ga4", WORLD, "identifiable_ai", "sessions", ...aiTotal, null]);
    summary.push([...lead(p), "ga4", WORLD, "identifiable_ai", "share_of_sessions", ...aiShare, null]);

    for (const page of input.pages) {
      for (const metric of ["organic_sessions", "first_visit_organic_users"]) {
        pagesTable.push([...lead(p), WORLD, page, metric, ...pair(`selected_page|${page}|${metric}`)]);
      }
    }

    ai.push([...lead(p), WORLD, "ai", "all_platforms", "sessions", ...aiTotal]);
    ai.push([...lead(p), WORLD, "ai", "all_platforms", "share_of_sessions", ...aiShare]);
    for (const platform of PLATFORMS) {
      ai.push([...lead(p), WORLD, "ai", platform, "sessions", ...pair(`ai|${platform}|sessions`)]);
    }
    const users = "chatgpt|all_pages|first_visit_chatgpt_users";
    ai.push([...lead(p), WORLD, "chatgpt", "all_pages", "first_visit_chatgpt_users", ...pair(users)]);
    for (const page of [...(landingPages.get(`${p.type}|${p.start}`) ?? [])].sort(byText)) {
      ai.push([...lead(p), WORLD, "chatgpt_landing_page", page, "sessions", ...pair(`chatgpt_landing_page|${page}|sessions`)]);
    }
  }
  return [
    { name: "summary", rows: summary },
    { name: "keywords", rows: keywordTable },
    { name: "pages", rows: pagesTable },
    { name: "ai_chatgpt", rows: ai },
    ...buildClientReport(raw, input.pages),
    ...buildKeywordTracker(raw, input.keywords, input.range.gsc),
  ];
}
