import { addDays } from "../dates";
import { type MainPage, mainPage, type PageDay, rankPages } from "../main-page";
import { aggregateGsc, type GscValues, type Num, ratio } from "../metrics";
import { periodEnd, periodStart } from "../periods";
import type { Cell } from "../pipeline/datasets";
import type { SnapshotTable } from "../pipeline/snapshot";
import { SAME_POSITION } from "./format";
import { type Dates, daysIn } from "./ranges";

export type Granularity = "day" | "week" | "month";
export const GRANULARITIES: Granularity[] = ["day", "week", "month"];
type GscDay = { clicks: number; impressions: number; position: Num };

export const EMPTY_GSC: GscValues = { clicks: null, impressions: null, ctr: null, position: null };

const derived = new WeakMap<object, Map<string, unknown>>();

/** Keeps work derived from a table until a new snapshot replaces that table, so page changes stay quick. */
export function once<T>(table: object, name: string, build: () => T): T {
  let made = derived.get(table);
  if (!made) derived.set(table, (made = new Map()));
  if (!made.has(name)) made.set(name, build());
  return made.get(name) as T;
}

/** Every date in a range, in order. */
function* datesOf({ start, end }: Dates): Generator<string> {
  for (let d = start; d <= end; d = addDays(d, 1)) yield d;
}

/** Daily Search Console rows grouped by a series name, for any date range. */
export class GscSeries {
  private readonly series = new Map<string, Map<string, GscDay[]>>();

  /** One row can count toward several series, such as a keyword and each of its lists. */
  constructor(table: SnapshotTable, seriesOf: (row: Record<string, Cell>) => string[]) {
    for (const row of records(table)) {
      const day = { clicks: Number(row.clicks), impressions: Number(row.impressions), position: row.position as Num };
      for (const name of seriesOf(row)) {
        let dates = this.series.get(name);
        if (!dates) this.series.set(name, (dates = new Map()));
        const list = dates.get(String(row.date));
        if (list) list.push(day);
        else dates.set(String(row.date), [day]);
      }
    }
  }

  /** Null values mean Search Console returned nothing, which is not the same as zero. */
  total(name: string, dates: Dates): GscValues {
    const series = this.series.get(name);
    if (!series) return EMPTY_GSC;
    const rows: GscDay[] = [];
    for (const date of datesOf(dates)) rows.push(...(series.get(date) ?? []));
    return aggregateGsc(rows);
  }
}

/** Column places by name. Reading cells in place is much quicker than making an object for every row. */
const cells = (table: SnapshotTable, ...names: string[]) => names.map((n) => table.columns.indexOf(n));

export function records(table: SnapshotTable): Record<string, Cell>[] {
  return table.rows.map((row) => Object.fromEntries(table.columns.map((name, i) => [name, row[i]])));
}

/** exact: GA4's own total for the whole period. daily_sum: daily values added up, which can run slightly high. */
export type Basis = "exact" | "daily_sum";
export type Ga4Value = { value: Num; basis: Basis | null };

/**
 * GA4 values for any range. Weeks and months use the total GA4 reports; other ranges add up
 * daily sessions. Users are never added up, so they exist only for whole periods.
 */
export class Ga4Series {
  private readonly periods = new Set<string>();
  private readonly exact = new Map<string, number>();
  private readonly daily = new Map<string, Map<string, number>>();

  constructor(period: SnapshotTable, daily: { segment: string; table: SnapshotTable; item: string; value: string }[]) {
    const [start, end, segment, item, metric, value] = cells(period, "period_start", "data_through", "segment", "item", "metric", "value");
    for (const r of period.rows) {
      const at = `${r[start]}|${r[end]}`;
      this.periods.add(at);
      this.exact.set(`${at}|${r[segment]}|${r[item]}|${r[metric]}`, Number(r[value]));
    }
    for (const { segment, table, item, value } of daily) {
      const [date, itemAt, valueAt] = cells(table, "date", item, value);
      for (const r of table.rows) {
        const key = `${segment}|${r[itemAt]}`;
        const series = this.daily.get(key) ?? new Map<string, number>();
        // Several sources can belong to one platform on the same day.
        series.set(String(r[date]), (series.get(String(r[date])) ?? 0) + Number(r[valueAt]));
        this.daily.set(key, series);
      }
    }
  }

  hasExact({ start, end }: Dates): boolean {
    return this.periods.has(`${start}|${end}`);
  }

  /** The reports are complete and unthresholded, so a missing row inside coverage is a confirmed zero. */
  exactValue(segment: string, item: string, metric: string, { start, end }: Dates): Num {
    return this.hasExact({ start, end }) ? (this.exact.get(`${start}|${end}|${segment}|${item}|${metric}`) ?? 0) : null;
  }

  dailySum(segment: string, items: string[], dates: Dates): number {
    let sum = 0;
    for (const item of items) {
      const series = this.daily.get(`${segment}|${item}`);
      if (series) for (const date of datesOf(dates)) sum += series.get(date) ?? 0;
    }
    return sum;
  }

  items(segment: string): string[] {
    return [...this.daily.keys()].filter((k) => k.startsWith(`${segment}|`)).map((k) => k.slice(segment.length + 1));
  }

  /** Both periods use the same basis, so a change never mixes two ways of counting. */
  basisFor(current: Dates, previous: Dates | null): Basis {
    return this.hasExact(current) && (!previous || this.hasExact(previous)) ? "exact" : "daily_sum";
  }

  sessions(segment: string, item: string, dates: Dates, basis: Basis, metric = "sessions"): number {
    if (basis === "exact") return this.exactValue(segment, item, metric, dates)!;
    const items = item === "all_platforms" ? this.items(segment) : [item];
    return this.dailySum(segment, items, dates);
  }
}

/**
 * People counted the client's way. GA4 counts each person once per period, so a value exists only
 * for a period GA4 was asked about. Days are never added up; other dates give null.
 */
export class PeopleSeries {
  private readonly values = new Map<string, number>();
  private readonly covered = new Set<string>();
  private readonly days = new Set<string>();

  /** `days` names every day with client data, when `daily` holds only part of it. */
  constructor(period: SnapshotTable, daily: SnapshotTable, days: string[] = []) {
    {
      const [definition, geography, item, start, end, value] = cells(period, "definition", "geography", "item", "period_start", "data_through", "value");
      for (const r of period.rows) {
        const dates = `${r[start]}|${r[end]}`;
        this.covered.add(`${r[definition]}|${dates}`);
        this.values.set(`${r[definition]}|${r[geography]}|${r[item]}|${dates}`, Number(r[value]));
      }
    }
    const [date, definition, geography, item, value] = cells(daily, "date", "definition", "geography", "item", "value");
    for (const r of daily.rows) {
      if (r[definition] === "gsc_clicks") continue;
      this.days.add(String(r[date]));
      this.values.set(`${r[definition]}|${r[geography]}|${r[item]}|${r[date]}|${r[date]}`, Number(r[value]));
    }
    for (const day of days) this.days.add(day);
  }

  has(definition: string, { start, end }: Dates): boolean {
    return start === end ? this.days.has(start) : this.covered.has(`${definition}|${start}|${end}`);
  }

  /** The reports are complete, so a covered period without a row is a confirmed zero. */
  value(definition: string, geography: string, item: string, dates: Dates | null): Num {
    return dates && this.has(definition, dates) ? (this.values.get(`${definition}|${geography}|${item}|${dates.start}|${dates.end}`) ?? 0) : null;
  }
}

/** Search clicks can be added across days. Null when a day has no data, so a total is never short. */
export class ClickSeries {
  private readonly clicks = new Map<string, number>();

  constructor(gsc: SnapshotTable, client: SnapshotTable) {
    for (const r of records(gsc)) if (r.segment === "all") this.clicks.set(`${r.geography}|overall|${r.date}`, Number(r.clicks));
    for (const r of records(client)) if (r.definition === "gsc_clicks") this.clicks.set(`${r.geography}|${r.item}|${r.date}`, Number(r.value));
  }

  total(geography: string, item: "overall" | "client_branded", dates: Dates | null): Num {
    if (!dates) return null;
    let sum = 0;
    for (const date of datesOf(dates)) {
      const value = this.clicks.get(`${geography}|${item}|${date}`);
      if (value === undefined) return null;
      sum += value;
    }
    return sum;
  }

  /** Branded clicks, the client's way. The rest is a subtraction, so it includes searches Google hides. */
  branded(geography: string, dates: Dates | null): { overall: Num; branded: Num; other: Num; share: Num } {
    const [overall, branded] = [this.total(geography, "overall", dates), this.total(geography, "client_branded", dates)];
    return { overall, branded, other: overall === null || branded === null ? null : overall - branded, share: ratio(branded, overall) };
  }
}

/** Keyword and page rows by day. The main page is always chosen from the whole period asked for. */
export class PageSeries {
  private readonly days = new Map<string, Map<string, PageDay[]>>();
  private readonly chosen = new Map<string, MainPage | null>();

  constructor(table: SnapshotTable) {
    const [date, keyword, page, clicks, impressions, position] = ["date", "keyword", "page", "clicks", "impressions", "position"].map((c) => table.columns.indexOf(c));
    for (const r of table.rows) {
      const name = String(r[keyword]);
      let dates = this.days.get(name);
      if (!dates) this.days.set(name, (dates = new Map()));
      const row: PageDay = { page: String(r[page]), clicks: Number(r[clicks]), impressions: Number(r[impressions]), position: Number(r[position]) };
      const list = dates.get(String(r[date]));
      if (list) list.push(row);
      else dates.set(String(r[date]), [row]);
    }
  }

  private rows(keyword: string, dates: Dates): PageDay[] {
    const days = this.days.get(keyword);
    return days ? [...datesOf(dates)].flatMap((d) => days.get(d) ?? []) : [];
  }

  main(keyword: string, dates: Dates): MainPage | null {
    const key = `${keyword}|${dates.start}|${dates.end}`;
    let found = this.chosen.get(key);
    if (found === undefined) this.chosen.set(key, (found = mainPage(this.rows(keyword, dates))));
    return found;
  }

  /** One given page's own figures for part of a period, whether or not it leads in that part. */
  on(keyword: string, page: string, dates: Dates): MainPage | null {
    return rankPages(this.rows(keyword, dates).filter((r) => r.page === page))[0] ?? null;
  }
}

export type Bucket = Dates & { days: number; whole: boolean; values: Record<string, Num> };

/** Cuts a range into days, Monday-Sunday weeks or calendar months. The ends can be shorter. */
export function buckets(dates: Dates, granularity: Granularity, valuesOf: (dates: Dates) => Record<string, Num>): Bucket[] {
  const out: Bucket[] = [];
  let at = dates.start;
  while (at <= dates.end) {
    const start = granularity === "day" ? at : periodStart(granularity, at);
    const full = granularity === "day" ? at : periodEnd(granularity, start);
    const end = full < dates.end ? full : dates.end;
    const part = { start: at, end };
    out.push({ ...part, days: daysIn(part), whole: at === start && end === full, values: valuesOf(part) });
    at = addDays(end, 1);
  }
  return out;
}

export type TrendData = Record<Granularity, Bucket[]>;

export function trend(dates: Dates, valuesOf: (dates: Dates) => Record<string, Num>): TrendData {
  return Object.fromEntries(GRANULARITIES.map((g) => [g, buckets(dates, g, valuesOf)])) as TrendData;
}

export type Movement = "improved" | "declined" | "unchanged" | "unknown";

/** For positions, where a lower number is better. Differences under 0.05 are treated as no change. */
export function positionMovement(current: Num, previous: Num): Movement {
  if (current === null || previous === null) return "unknown";
  const gain = previous - current;
  return Math.abs(gain) < SAME_POSITION ? "unchanged" : gain > 0 ? "improved" : "declined";
}
