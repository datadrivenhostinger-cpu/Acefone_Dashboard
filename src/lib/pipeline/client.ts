import {
  ALL_PLATFORMS,
  CLIENT_BRAND,
  clientPlatformOf,
  COUNTRIES,
  EARLIER_DEFINITIONS,
  FIRST_USER_AI,
  FIRST_USER_CHANNELS,
  FIRST_USER_CHATGPT,
  FIRST_USER_ORGANIC,
  type Geography,
  GEOGRAPHY_KEYS,
  GSC_COUNTRIES,
  ORGANIC_MEDIUM,
  REGISTRY,
  SECTION_KEYS,
  sectionFilter,
} from "../client-metrics";
import { presetDates, previousDates } from "../dashboard/ranges";
import { addDays } from "../dates";
import { crossesNewYear, ga4Date, ga4PeriodStart, periodsIn, periodStart, type PeriodType } from "../periods";
import type { Cell, Table } from "./datasets";
import { change, ratio } from "../metrics";
import { type Ga4Result, type GscResult, windowName } from "./fetch";
import { type Ga4Filter, type Ga4Job, type GscFilter, type GscJob, landingPageKey, type Range } from "./jobs";

/**
 * How often data is collected is separate from what period a number describes. A span is one
 * collection run; the periods below are what the client reports.
 */
export type ClientPeriodType = PeriodType | "rolling_30" | "preset";
export type ClientPeriod = Range & { type: ClientPeriodType; dataEnd: string; status: "complete" | "partial" };
type Collected = "day" | PeriodType | "windows";

export type Family = {
  id: string;
  definition: string;
  dimensions: string[];
  filters: Ga4Filter[];
  /** false: worldwide only. */
  geographies: boolean;
  collect: Collected[];
  /** Whether the 30-day windows are needed. */
  rolling: boolean;
  /** Items that always get a row, so a zero is explicit. */
  items: string[];
  itemOf: (dimensions: string[]) => string | null;
};

const EVERYTHING: Collected[] = ["day", "week", "month", "week_sun_sat", "windows"];

export function families(pages: string[]): Family[] {
  const spelled = new Map(pages.map((p) => [landingPageKey(p), p]));
  const section = (id: string, definition: string, field: "unifiedPagePathScreen" | "landingPage", collect: Collected[], rolling: boolean): Family[] =>
    SECTION_KEYS.map((key) => ({
      id: `${id}-${key}`,
      definition,
      dimensions: [],
      filters: [FIRST_USER_ORGANIC, sectionFilter(key, field)],
      geographies: true,
      collect,
      rolling,
      items: [key],
      itemOf: () => key,
    }));
  return [
    {
      id: "acquisition",
      definition: "acquisition_users",
      dimensions: ["firstUserPrimaryChannelGroup"],
      filters: [FIRST_USER_CHANNELS],
      geographies: true,
      collect: EVERYTHING,
      rolling: true,
      items: ["organic_search", "direct"],
      itemOf: ([channel]) => (channel === "Direct" ? "direct" : "organic_search"),
    },
    ...section("section", "organic_section_users", "unifiedPagePathScreen", EVERYTHING, true),
    ...section("landing", "organic_landing_users", "landingPage", ["week", "month"], false),
    {
      id: "ai",
      definition: "ai_users",
      dimensions: ["firstUserSourceMedium"],
      filters: [FIRST_USER_AI],
      geographies: true,
      collect: EVERYTHING,
      rolling: true,
      items: [...ALL_PLATFORMS],
      itemOf: ([source]) => clientPlatformOf(source),
    },
    {
      id: "pages",
      definition: "selected_page_users",
      dimensions: ["landingPage"],
      filters: [ORGANIC_MEDIUM, FIRST_USER_ORGANIC, { field: "landingPage", values: [...new Set(pages.flatMap((p) => [landingPageKey(p), p]))] }],
      geographies: false,
      collect: EVERYTHING,
      rolling: false,
      items: [],
      itemOf: ([page]) => spelled.get(landingPageKey(page)) ?? null,
    },
    {
      id: "chatgpt-pages",
      definition: "chatgpt_page_users",
      dimensions: ["landingPage"],
      filters: [FIRST_USER_CHATGPT],
      geographies: false,
      collect: EVERYTHING,
      rolling: false,
      items: [],
      itemOf: ([page]) => page || "(empty)",
    },
  ];
}

const NAMED = Object.keys(COUNTRIES);
/** Three reports cover five geographies: one row per named country, worldwide, and everyone else. */
export type Part = { id: string; dimension: boolean; filter: Ga4Filter | null; covers: Geography[] };
const PARTS: Part[] = [
  { id: "countries", dimension: true, filter: { field: "country", values: NAMED } as Ga4Filter, covers: Object.values(COUNTRIES) },
  { id: "worldwide", dimension: false, filter: null, covers: ["worldwide"] as Geography[] },
  { id: "others", dimension: false, filter: { field: "country", values: NAMED, not: true } as Ga4Filter, covers: ["others"] as Geography[] },
];
export const partsOf = (family: Family) => (family.geographies ? PARTS : PARTS.filter((p) => p.id === "worldwide"));

/** Every 30-day window that ends on a Saturday inside the span and starts inside the history. */
export function rollingWindows(span: Range, historyStart: string): ClientPeriod[] {
  const out: ClientPeriod[] = [];
  const day = new Date(`${span.start}T00:00:00Z`).getUTCDay();
  for (let end = addDays(span.start, 6 - day); end <= span.end; end = addDays(end, 7)) {
    const start = addDays(end, -29);
    if (start >= historyStart) out.push({ type: "rolling_30", start, end, dataEnd: end, status: "complete" });
  }
  return out;
}

/** The ranges behind the dashboard's quick date choices, with the period each is compared with. */
export function presetWindows(end: string, historyStart: string): ClientPeriod[] {
  const seen = new Map<string, ClientPeriod>();
  const add = (range: Range) => {
    if (range.start >= historyStart) seen.set(windowName(range), { type: "preset", ...range, dataEnd: range.end, status: "complete" });
  };
  for (const preset of ["last-7", "last-30", "last-90", "last-6-months", "last-12-months"] as const) {
    const dates = presetDates(preset, end);
    add(dates);
    add(previousDates(dates));
  }
  const month = presetDates("this-month", end);
  add(month);
  add(previousDates(month, true));
  return [...seen.values()];
}

/** Named periods touched by a span. Sunday-Saturday weeks are kept only when whole. */
function calendarPeriods(type: PeriodType, span: Range, historyStart: string): ClientPeriod[] {
  const from = periodStart(type, span.start);
  return periodsIn(type, from < historyStart ? historyStart : from, span.end).filter((p) => type !== "week_sun_sat" || p.status === "complete");
}

const windowsFor = (family: Family, span: Range, historyStart: string): ClientPeriod[] => [
  ...(family.rolling ? rollingWindows(span, historyStart) : []),
  ...presetWindows(span.end, historyStart),
  // GA4's own week numbers split the week that holds 1 January, so that one is asked for by date.
  ...calendarPeriods("week_sun_sat", span, historyStart).filter((w) => crossesNewYear({ ...w, type: "week_sun_sat" })),
];

const GRAIN_DIMENSION = { day: "date", week: "isoYearIsoWeek", month: "yearMonth", week_sun_sat: "yearWeek" } as const;

type Planned = { job: Ga4Job; family: Family; part: Part; collected: Collected; periods: ClientPeriod[] };

export function clientGa4Plan(span: Range, historyStart: string, pages: string[]): Planned[] {
  const out: Planned[] = [];
  for (const family of families(pages)) {
    for (const part of partsOf(family)) {
      const base = {
        metric: "totalUsers" as const,
        filters: [...family.filters, ...(part.filter ? [part.filter] : [])],
      };
      const own = [...(part.dimension ? ["country"] : []), ...family.dimensions];
      const id = `ga4/client-${span.end}-${family.id}-${part.id}`;
      for (const collected of family.collect) {
        if (collected === "windows") {
          const windows = windowsFor(family, span, historyStart);
          // The same dates can serve two purposes, such as "last 30 days" on a Saturday. They are asked for once.
          const distinct = [...new Map(windows.map(({ start, end }) => [windowName({ start, end }), { start, end }])).values()];
          for (let i = 0; i < distinct.length; i += 4) {
            const ranges = distinct.slice(i, i + 4);
            const names = new Set(ranges.map(windowName));
            const starts = ranges.map((r) => r.start).sort();
            const ends = ranges.map((r) => r.end).sort();
            out.push({
              job: { ...base, id: `${id}-windows-${i / 4 + 1}`, grain: "none", start: starts[0], end: ends.at(-1)!, dimensions: own, windows: ranges },
              family,
              part,
              collected,
              periods: windows.filter((w) => names.has(windowName(w))),
            });
          }
          continue;
        }
        const periods = collected === "day" ? [] : calendarPeriods(collected, span, historyStart);
        if (collected !== "day" && periods.length === 0) continue;
        out.push({
          job: {
            ...base,
            id: `${id}-${collected}`,
            grain: collected,
            start: collected === "day" ? span.start : periods[0].start,
            end: collected === "week_sun_sat" ? periods.at(-1)!.end : span.end,
            dimensions: [GRAIN_DIMENSION[collected], ...own],
          },
          family,
          part,
          collected,
          // The split week is replaced by its dated window.
          periods: collected === "week_sun_sat" ? periods.filter((p) => !crossesNewYear({ ...p, type: collected })) : periods,
        });
      }
    }
  }
  return out;
}

export function clientGscJobs(span: Range): GscJob[] {
  const country = (operator: string, expression: string): GscFilter => ({ dimension: "country", operator, expression });
  const scope: Record<Geography, GscFilter[]> = {
    worldwide: [],
    ...(Object.fromEntries(Object.entries(GSC_COUNTRIES).map(([code, geo]) => [geo, [country("equals", code)]])) as Record<"india" | "united_states" | "united_kingdom", GscFilter[]>),
    others: Object.keys(GSC_COUNTRIES).map((code) => country("notEquals", code)),
  };
  return GEOGRAPHY_KEYS.flatMap((geo) =>
    // Worldwide and India overall clicks are already in gsc_daily.
    (geo === "worldwide" || geo === "india" ? ["client_branded"] : ["overall", "client_branded"]).map((item) => ({
      id: `gsc/client-${span.end}-${geo}-${item}`,
      start: span.start,
      end: span.end,
      dimensions: ["date"],
      filters: [...scope[geo], ...(item === "overall" ? [] : [CLIENT_BRAND])],
    })),
  );
}

export type ClientSpans = { ga4: Range[]; gsc: Range[] };
export type ClientInputs = {
  spans: ClientSpans;
  ga4: Map<string, Ga4Result>;
  gsc: Map<string, GscResult>;
};

const DAYS = function* ({ start, end }: Range) {
  for (let d = start; d <= end; d = addDays(d, 1)) yield d;
};

/**
 * Turns the reports into rows. A later span replaces whatever an earlier one said about the same
 * period, so a revised value never leaves a duplicate or a leftover behind.
 */
export function buildClient(input: ClientInputs, pages: string[]): Table[] {
  const history = input.spans.ga4[0].start;
  // One entry per report shape, geography and period, holding its items.
  const store = new Map<string, { family: Family; geography: Geography; period: ClientPeriod | string; items: Map<string, number> }>();
  const at = (family: Family, geography: Geography, period: ClientPeriod | string) =>
    `${family.id}|${geography}|${typeof period === "string" ? period : `${period.type}|${windowName(period)}`}`;

  input.spans.ga4.forEach((span, index) => {
    const newest = index === input.spans.ga4.length - 1;
    for (const { job, family, part, collected, periods } of clientGa4Plan(span, history, pages)) {
      const covered: (ClientPeriod | string)[] = collected === "day" ? [...DAYS(span)] : periods.filter((p) => p.type !== "preset" || newest);
      for (const geography of part.covers) {
        for (const period of covered) store.set(at(family, geography, period), { family, geography, period, items: new Map(family.items.map((i) => [i, 0])) });
      }
      const byStart = new Map(periods.map((p) => [p.start, p]));
      for (const { d, v } of input.ga4.get(job.id)!.rows) {
        let rest: string[];
        let found: (ClientPeriod | string)[];
        if (collected === "windows") {
          // GA4 names the range only when a report holds more than one.
          const single = job.windows!.length === 1;
          const name = single ? windowName(job.windows![0]) : d.at(-1);
          found = periods.filter((p) => windowName(p) === name);
          rest = single ? d : d.slice(0, -1);
        } else {
          const period = collected === "day" ? ga4Date(d[0]) : byStart.get(ga4PeriodStart(collected, d[0]));
          found = period ? [period] : [];
          rest = d.slice(1);
        }
        if (found.length === 0) {
          if (collected === "week_sun_sat") continue; // Half of a split New Year week.
          throw new Error(`${job.id}: unexpected period ${d.join(" | ")}`);
        }
        const geography = part.dimension ? COUNTRIES[rest[0]] : part.covers[0];
        const item = family.itemOf(part.dimension ? rest.slice(1) : rest);
        if (item === null) throw new Error(`${job.id}: unexpected item ${rest.join(" | ")}`);
        for (const period of found) {
          // A quick-choice window from an older run has no entry.
          const items = store.get(at(family, geography, period))?.items;
          items?.set(item, (items.get(item) ?? 0) + v);
        }
      }
    }
  });

  const daily: Cell[][] = [];
  const period: Cell[][] = [];
  for (const { family, geography, period: p, items } of store.values()) {
    for (const [item, value] of items) {
      if (typeof p === "string") {
        // AI platforms have mostly empty days; a day without a row is a zero.
        if (value > 0 || family.definition !== "ai_users") daily.push([p, family.definition, geography, item, value]);
      } else period.push([family.definition, geography, item, p.type, p.start, p.end, p.end, p.dataEnd, p.status, value]);
    }
  }

  const clicks = new Map<string, Cell[]>();
  for (const span of input.spans.gsc) {
    for (const job of clientGscJobs(span)) {
      const [geography, item] = job.id.replace(`gsc/client-${span.end}-`, "").split("-");
      const found = new Map(input.gsc.get(job.id)!.rows.map((r) => [r.keys[0], r.clicks]));
      for (const date of DAYS(span)) clicks.set(`${date}|${geography}|${item}`, [date, "gsc_clicks", geography, item, found.get(date) ?? 0]);
    }
  }
  daily.push(...clicks.values());

  const order = (rows: Cell[][], columns: number[]) =>
    rows.sort((a, b) => {
      for (const i of columns) if (a[i] !== b[i]) return String(a[i]) < String(b[i]) ? -1 : 1;
      return 0;
    });
  return [
    { name: "client_daily", rows: order(daily, [0, 1, 2, 3]) },
    { name: "client_period", rows: order(period, [4, 5, 3, 0, 1, 2]) },
    {
      name: "metric_registry",
      rows: [
        ...REGISTRY.map((r): Cell[] => [r.id, r.label, r.source, r.metric, r.dimensions, r.filters, r.notApplied || "None", r.geographies, r.window, r.aggregation, r.coverage, r.validation]),
        ...EARLIER_DEFINITIONS.map(([id, text]): Cell[] => [id, text, "Earlier dataset", "See config_lists", "-", "-", "None", "See dataset", "See dataset", "See config_lists", "From 2025-09-01", "Validated in the first extraction"]),
      ],
    },
  ];
}

const REPORTED: Record<string, ClientPeriodType[]> = {
  acquisition_users: ["rolling_30", "month"],
  organic_section_users: ["rolling_30", "month"],
  ai_users: ["rolling_30", "month"],
  selected_page_users: ["week_sun_sat"],
};

/**
 * The client's report in one tab. As in their tracker, each 30-day window is compared with the
 * one reported a week earlier, so those two overlap by 23 days.
 */
export function buildClientReport(raw: Table[], pages: string[]): Table[] {
  const rows = (name: string) => raw.find((t) => t.name === name)?.rows ?? [];
  if (rows("client_period").length === 0) return [];
  type Item = { current: Map<string, number>; period: Cell[] };
  const series = new Map<string, Item>();
  const periods = new Map<ClientPeriodType, Map<string, Cell[]>>();
  for (const [definition, geography, item, type, start, end, , through, status, value] of rows("client_period")) {
    if (!REPORTED[definition as string]?.includes(type as ClientPeriodType)) continue;
    const list = periods.get(type as ClientPeriodType) ?? new Map<string, Cell[]>();
    list.set(start as string, [type, start, end, through, status]);
    periods.set(type as ClientPeriodType, list);
    const key = `${definition}|${geography}|${item}`;
    const entry = series.get(key) ?? { current: new Map(), period: [] };
    entry.current.set(`${type}|${start}`, value as number);
    series.set(key, entry);
  }

  // Search clicks can be added across days, so they use the same periods.
  const clicks = new Map<string, number>();
  const last = (rows("gsc_daily").at(-1)?.[0] ?? "") as string;
  for (const r of rows("gsc_daily")) if (r[2] === "all") clicks.set(`${r[0]}|${r[1]}|overall`, r[3] as number);
  for (const [date, definition, geography, item, value] of rows("client_daily")) if (definition === "gsc_clicks") clicks.set(`${date}|${geography}|${item}`, value as number);
  const sum = (geography: string, item: string, start: string, end: string) => [...DAYS({ start, end })].reduce((a, d) => a + (clicks.get(`${d}|${geography}|${item}`) ?? 0), 0);

  const out: Cell[][] = [];
  for (const [type, list] of periods) {
    const ordered = [...list.values()].sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    ordered.forEach((lead, i) => {
      const before = ordered[i - 1];
      const comparable = lead[4] === "complete";
      const push = (definition: string, geography: string, item: string, now: number | null, old: number | null) => {
        const d = comparable ? change(now, old) : { absolute: null, percent: null };
        const round = (v: number | null) => v === null ? null : Number(v.toFixed(6));
        out.push([...lead, definition, geography, item, round(now), round(old), round(d.absolute), round(d.percent)]);
      };
      const value = (key: string, period: Cell[] | undefined) => (period ? (series.get(key)!.current.get(`${type}|${period[1]}`) ?? 0) : null);
      for (const [definition, types] of Object.entries(REPORTED)) {
        if (!types.includes(type)) continue;
        if (definition === "selected_page_users") {
          for (const page of pages) {
            const key = `${definition}|worldwide|${page}`;
            if (series.has(key)) push(definition, "worldwide", page, value(key, lead), value(key, before));
          }
          continue;
        }
        for (const key of series.keys()) {
          const [d, geography, item] = key.split("|");
          if (d === definition) push(definition, geography, item, value(key, lead), value(key, before));
        }
      }
      if (type === "week_sun_sat") return;
      for (const geography of GEOGRAPHY_KEYS) {
        const read = (period: Cell[] | undefined) => {
          if (!period || String(period[3]) > last) return { overall: null, branded: null, share: null };
          const [overall, branded] = ["overall", "client_branded"].map((item) => sum(geography, item, period[1] as string, period[3] as string));
          return { overall, branded, share: ratio(branded, overall) };
        };
        const [now, old] = [read(lead), read(before)];
        push("gsc_clicks", geography, "overall", now.overall, old.overall);
        push("gsc_clicks", geography, "client_branded", now.branded, old.branded);
        push("gsc_clicks", geography, "client_branded_share", now.share, old.share);
      }
    });
  }
  return [{ name: "client_traffic", rows: out }];
}
