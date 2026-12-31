import { addDays } from "../dates";
import { crossesNewYear, ga4Date, ga4PeriodStart, mondayOf, periodsIn, sundayOf, sunSatWeeks } from "../periods";
import { AI_SOURCE_PATTERN, keywordPatterns, rules } from "../rules";

export type GscFilter = { dimension: string; operator: string; expression: string };
export type GscJob = {
  id: string;
  start: string;
  end: string;
  dimensions: string[];
  filters: GscFilter[];
  /** Ranked tables use one page of 25,000 rows and keep the top N; other jobs read every page. */
  keepTop?: number;
};

export type Grain = "day" | "week" | "month" | "week_sun_sat" | "none";
export type Ga4Filter = {
  field: string;
  regex?: string;
  values?: string[];
  exact?: string;
  contains?: string;
  caseSensitive?: boolean;
  /** Keeps everything that does not match, including "(not set)". */
  not?: boolean;
};
export type Ga4Job = {
  id: string;
  grain: Grain;
  start: string;
  end: string;
  dimensions: string[];
  metric: "sessions" | "totalUsers";
  filters: Ga4Filter[];
  /** Up to four exact date ranges in one report. GA4 adds the range name as the last dimension. */
  windows?: Range[];
};

const INDIA: GscFilter = { dimension: "country", operator: "equals", expression: "ind" };
const KEYWORD_CHUNK_DAYS = 91;

export type GscScope = "india" | "worldwide";
export const GSC_SCOPES: GscScope[] = ["india", "worldwide"];
export const GSC_SEGMENTS = ["all", "branded", "non_branded"] as const;
export const BREAKDOWNS = ["query", "page", "device", "country"] as const;

/** Oldest dates first, because Search Console drops them first. */
export function gscJobs(start: string, end: string, keywordKeys: string[]): GscJob[] {
  const jobs: GscJob[] = [];
  const brand = (operator: string): GscFilter => ({
    dimension: "query",
    operator,
    expression: `(?i)${rules.brandPattern}`,
  });
  for (const scope of GSC_SCOPES) {
    for (const segment of GSC_SEGMENTS) {
      jobs.push({
        id: `gsc/daily-${scope}-${segment}`,
        start,
        end,
        dimensions: ["date"],
        filters: [
          ...(scope === "india" ? [INDIA] : []),
          ...(segment === "all" ? [] : [brand(segment === "branded" ? "includingRegex" : "excludingRegex")]),
        ],
      });
    }
  }
  const patterns = keywordPatterns(keywordKeys);
  for (let from = start; from <= end; from = addDays(from, KEYWORD_CHUNK_DAYS)) {
    const last = addDays(from, KEYWORD_CHUNK_DAYS - 1);
    patterns.forEach((expression, i) =>
      jobs.push({
        id: `gsc/keywords-${from}-${i + 1}`,
        start: from,
        end: last < end ? last : end,
        dimensions: ["date", "query"],
        filters: [INDIA, { dimension: "query", operator: "includingRegex", expression }],
      }),
    );
  }
  for (const month of periodsIn("month", start, end)) {
    for (const dimension of BREAKDOWNS) {
      jobs.push({
        id: `gsc/top-${dimension}-${month.start.slice(0, 7)}`,
        start: month.start,
        end: month.dataEnd,
        dimensions: [dimension],
        filters: [],
        keepTop: rules.breakdownLimits[dimension],
      });
    }
  }
  // Evidence for reviewing the brand rule: every disclosed query it matches.
  jobs.push({
    id: "gsc/brand-review",
    start,
    end,
    dimensions: ["query"],
    filters: [brand("includingRegex")],
  });
  return jobs;
}

const GRAIN_DIMENSION = { day: "date", week: "isoYearIsoWeek", month: "yearMonth", week_sun_sat: "yearWeek" } as const;

export function landingPageKey(page: string): string {
  return page.length > 1 ? page.replace(/\/$/, "") : page;
}

type Spec = [name: string, grains: Grain[], dims: string[], metric: Ga4Job["metric"], filters: Ga4Filter[]];

function ga4Specs(pages: string[]): Spec[] {
  const organic: Ga4Filter = { field: "sessionDefaultChannelGroup", values: [rules.organicChannel] };
  const site: Ga4Filter = { field: "hostName", values: [rules.siteHost] };
  const selected: Ga4Filter = {
    field: "landingPage",
    values: [...new Set(pages.flatMap((p) => [landingPageKey(p), p]))],
  };
  const ai: Ga4Filter = { field: "sessionSource", regex: AI_SOURCE_PATTERN };
  const chatgpt: Ga4Filter = { field: "sessionSource", regex: rules.aiPlatforms.ChatGPT };

  const all: Grain[] = ["day", "week", "month"];
  const exact: Grain[] = ["week", "month"];
  return [
    ["total", all, [], "sessions", []],
    [
      "channels",
      all,
      ["sessionDefaultChannelGroup"],
      "sessions",
      [{ field: "sessionDefaultChannelGroup", values: [rules.organicChannel, "Direct"] }],
    ],
    ["blog", all, [], "sessions", [organic, { field: "landingPage", regex: rules.blogPattern }]],
    ["pages", all, ["landingPage"], "sessions", [organic, site, selected]],
    [
      "page-users",
      exact,
      ["landingPage"],
      "totalUsers",
      [{ field: "firstUserMedium", values: ["organic"] }, site, selected],
    ],
    ["ai", all, ["sessionSource", "sessionMedium"], "sessions", [ai]],
    ["ai-total", exact, [], "sessions", [ai]],
    ["chatgpt-pages", all, ["landingPage"], "sessions", [chatgpt]],
    [
      "chatgpt-users",
      exact,
      [],
      "totalUsers",
      [{ field: "firstUserSource", regex: rules.legacyChatgptPattern }, site],
    ],
  ];
}

export function ga4Jobs(start: string, end: string, pages: string[]): Ga4Job[] {
  const months = periodsIn("month", start, end);
  return ga4Specs(pages).flatMap(([name, grains, dims, metric, filters]) =>
    // Dates inside a single month hold no month that can be reported.
    grains.filter((grain) => grain !== "month" || months.length > 0).map((grain) => ({
      id: `ga4/${name}-${grain}`,
      grain,
      // A month cut off at the start is not reported, so it is not requested either.
      start: grain === "month" ? months[0].start : start,
      end,
      dimensions: [...(grain === "none" ? [] : [GRAIN_DIMENSION[grain]]), ...dims],
      metric,
      filters,
    })),
  );
}

/** Every AI-like source in the period, reviewed by hand before platforms are fixed. */
export function aiDiscoveryJob(start: string, end: string): Ga4Job {
  return {
    id: "ga4/ai-discovery",
    grain: "none",
    start,
    end,
    dimensions: ["sessionSource", "sessionMedium", "sessionDefaultChannelGroup"],
    metric: "sessions",
    filters: [
      {
        field: "sessionSource",
        regex:
          "chatgpt|openai|perplexity|gemini|bard|claude|anthropic|copilot|deepseek|grok|(^|\\.)x\\.ai|meta\\.ai|mistral|you\\.com|phind|poe\\.com|kimi|moonshot|qwen|doubao|genspark|manus|duck\\.ai|notebooklm|(^|[^a-z])ai([^a-z]|$)|gpt|llm",
      },
    ],
  };
}

/** Halves a sampled report on a boundary that never splits a week or month. */
export function splitJob(job: Ga4Job): [Ga4Job, Ga4Job] | null {
  if (job.grain === "none") return null;
  let middle: string;
  if (job.grain === "day") {
    const days = Math.round((Date.parse(job.end) - Date.parse(job.start)) / 86_400_000) + 1;
    if (days < 2) return null;
    middle = addDays(job.start, Math.floor(days / 2));
  } else {
    const periods = periodsIn(job.grain, job.start, job.end);
    if (periods.length < 2) return null;
    middle = periods[Math.floor(periods.length / 2)].start;
  }
  return [
    { ...job, id: `${job.id}.a`, end: addDays(middle, -1) },
    { ...job, id: `${job.id}.b`, start: middle },
  ];
}

/** One job per distinct field combination that mixes scopes. */
export function ga4JobsForCompatibility(jobs: Ga4Job[]): Ga4Job[] {
  const mixed = ["ga4/pages-week", "ga4/page-users-week", "ga4/ai-day", "ga4/chatgpt-pages-week", "ga4/chatgpt-users-week"];
  return jobs.filter((job) => mixed.includes(job.id));
}

/**
 * Earlier history added after the main range. Its jobs carry "backfill-" in their id, so
 * nothing already retrieved is requested again. The first month is requested whole,
 * because the main range starts part-way through it.
 */
export type Range = { start: string; end: string };

function backfillMonths(from: string, main: Range): Range {
  return { start: from, end: addDays(periodsIn("month", main.start, main.end)[0].start, -1) };
}

const asBackfill = <J extends { id: string }>(job: J): J => ({ ...job, id: job.id.replace("/", "/backfill-") });

/** The dataset a job belongs to, whichever part of the history it covers. */
export function seriesOf(id: string): string {
  return id.replace(/\/(backfill|add-\d{4}-\d\d-\d\d)-/, "/");
}

export function gscBackfillJobs(from: string, main: Range, keywordKeys: string[]): GscJob[] {
  const before = addDays(main.start, -1);
  const months = backfillMonths(from, main);
  const isMonthly = (job: GscJob) => job.id.includes("/top-");
  return [
    ...gscJobs(from, before, keywordKeys).filter((job) => !isMonthly(job)),
    ...gscJobs(months.start, months.end, keywordKeys).filter(isMonthly),
  ].map(asBackfill);
}

export function ga4BackfillJobs(from: string, main: Range, pages: string[]): Ga4Job[] {
  const before = addDays(main.start, -1);
  const months = backfillMonths(from, main);
  return [
    ...ga4Jobs(from, before, pages).filter((job) => job.grain !== "month"),
    ...ga4Jobs(months.start, months.end, pages).filter((job) => job.grain === "month"),
  ].map(asBackfill);
}

/** Exact Sunday-Saturday values. Weeks containing 1 January are asked for by date instead. */
export function ga4SunSatJobs(start: string, end: string, pages: string[]): Ga4Job[] {
  const weeks = sunSatWeeks(start, end);
  return ga4Specs(pages).flatMap(([name, , dimensions, metric, filters]) => [
    {
      id: `ga4/${name}-week_sun_sat`,
      grain: "week_sun_sat" as const,
      start: weeks[0].start,
      end: weeks.at(-1)!.end,
      dimensions: [GRAIN_DIMENSION.week_sun_sat, ...dimensions],
      metric,
      filters,
    },
    ...weeks.filter(crossesNewYear).map((w) => ({
      id: `ga4/${name}-week_sun_sat-${w.start}`,
      grain: "none" as const,
      start: w.start,
      end: w.end,
      dimensions,
      metric,
      filters,
    })),
  ]);
}

/** Days asked for again in each weekly run, because Google can still revise recent figures. */
export const LOOKBACK_DAYS = 7;

/** What a weekly run still has to collect: the new finalized dates and a short look back. Null when nothing is new. */
export function nextSpan(collectedTo: string, latest: string, lookback = LOOKBACK_DAYS): Range | null {
  return latest <= collectedTo ? null : { start: addDays(collectedTo, 1 - lookback), end: latest };
}

const asAddition = <J extends { id: string }>(job: J, end: string): J => ({ ...job, id: job.id.replace("/", `/add-${end}-`) });
const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

/** Only the periods a span touches. Whole weeks and months are asked for again so their totals stay exact. */
export function gscAdditionJobs(span: Range, keywordKeys: string[]): GscJob[] {
  const isMonthly = (job: GscJob) => job.id.includes("/top-");
  return [
    ...gscJobs(span.start, span.end, keywordKeys).filter((job) => !isMonthly(job)),
    ...gscJobs(monthOf(span.start), span.end, keywordKeys).filter(isMonthly),
  ].map((job) => asAddition(job, span.end));
}

export function ga4AdditionJobs(span: Range, pages: string[]): Ga4Job[] {
  const sunday = sundayOf(span.start);
  return [
    ...ga4Jobs(span.start, span.end, pages).filter((job) => job.grain === "day"),
    ...ga4Jobs(mondayOf(span.start), span.end, pages).filter((job) => job.grain === "week"),
    ...ga4Jobs(monthOf(span.start), span.end, pages).filter((job) => job.grain === "month"),
    ...(sunSatWeeks(sunday, span.end).length > 0 ? ga4SunSatJobs(sunday, span.end, pages) : []),
  ].map((job) => asAddition(job, span.end));
}

/** The first date of the day, week or month a GA4 row belongs to. */
function rowStart(grain: Grain, value: string): string {
  return grain === "day" ? ga4Date(value) : ga4PeriodStart(grain as "week" | "month" | "week_sun_sat", value);
}

/** Replaces every period the newer report covers and keeps the older ones. */
export function overlayGa4<R extends { d: string[] }>(job: Ga4Job, older: R[], newer: R[]): R[] {
  if (job.grain === "none") return newer;
  return [...older.filter((r) => rowStart(job.grain, r.d[0]) < job.start), ...newer];
}

export function overlayGsc<R extends { keys: string[] }>(job: GscJob, older: R[], newer: R[]): R[] {
  if (job.dimensions[0] === "date") return [...older.filter((r) => r.keys[0] < job.start), ...newer];
  if (!job.id.endsWith("/brand-review") && !job.id.endsWith("-brand-review")) return newer;
  // The list of matched searches only ever grows.
  const fresh = new Set(newer.map((r) => r.keys[0]));
  return [...older.filter((r) => !fresh.has(r.keys[0])), ...newer];
}
