import { KEYWORD_LISTS, type KeywordSlug, TARGETED_SLUG } from "../keyword-lists";
import { mainPage, type PageDay, trackerWindows, type Window } from "../main-page";
import { aggregateGsc, type Num } from "../metrics";
import { type Counts, countGroups, rankOf } from "../ranking";
import type { TrackedKeyword } from "../references";
import type { SnapshotTable } from "./snapshot";

/** Part of every file name. Raise it when a shape below changes, and older files are ignored, not misread. */
const FORMAT = "index-1";
export const windowsFile = (slug: string) => `${FORMAT}/windows-${slug}.json`;
export const daysFile = (slug: string) => `${FORMAT}/days-${slug}.json`;
export const peopleFile = (definition: string) => `${FORMAT}/people-${definition}.json`;

/** One keyword over one period. "position" is what its category reports; "average" covers all pages. */
export type KeywordFigures = { position: Num; average: Num; clicks: Num; impressions: Num; page: string | null };
/** Every whole reporting window of one category. The outer lists follow `windows`, the inner ones `keywords`. */
export type WindowsIndex = {
  keywords: string[];
  pages: string[];
  windows: Window[];
  /** Keywords per ranking group. Null when Search Console has a gap inside the window. */
  counts: (Counts | null)[];
  figures: [position: Num, average: Num, clicks: Num, impressions: Num, page: number | null][][];
};
/** One category's daily rows, oldest first, for dates that are not a reporting window. */
export type DaysIndex = {
  keywords: string[];
  pages: string[];
  dates: string[];
  own: [date: number, clicks: number, impressions: number, position: Num][][];
  /** Empty for the targeted list, which does not use pages. */
  byPage: [date: number, page: number, clicks: number, impressions: number, position: number][][];
};
export type PeopleIndex = { days: string[]; period: SnapshotTable; daily: SnapshotTable };

/** First place in a sorted list that is not before `date`. */
function from(dates: string[], date: string): number {
  let [low, high] = [0, dates.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (dates[mid] < date) low = mid + 1;
    else high = mid;
  }
  return low;
}
/** Rows whose first cell lies in [first, after). */
function slice<R extends [number, ...unknown[]]>(rows: R[], first: number, after: number): R[] {
  const at = (day: number) => {
    let [low, high] = [0, rows.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rows[mid][0] < day) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return rows.slice(at(first), at(after));
}

/** Any period worked out from daily rows, by the same rules as the stored windows. */
export function figuresFor(index: DaysIndex, slug: KeywordSlug, { start, end }: Window): KeywordFigures[] {
  const first = from(index.dates, start);
  const last = from(index.dates, end);
  const after = index.dates[last] === end ? last + 1 : last;
  return index.keywords.map((_, k) => {
    const own = aggregateGsc(slice(index.own[k], first, after).map(([, clicks, impressions, position]) => ({ clicks, impressions, position })));
    const base = { average: own.position, clicks: own.clicks, impressions: own.impressions };
    if (slug === TARGETED_SLUG) return { ...base, position: own.position, page: null };
    const main = mainPage(slice(index.byPage[k], first, after).map(([, page, clicks, impressions, position]): PageDay => ({ page: index.pages[page], clicks, impressions, position })));
    return { ...base, position: main?.position ?? null, page: main?.page ?? null };
  });
}

/** Seen by Search Console but without a page row would mean the page data is incomplete. */
export const isComplete = (f: KeywordFigures, periodComplete: boolean) => periodComplete && !(f.position === null && f.impressions !== null);

type Sources = { table: (name: string) => SnapshotTable; keywords: TrackedKeyword[]; range: Window; missing: string[] };

function buildDays({ table, keywords }: Sources, slug: KeywordSlug): DaysIndex {
  const tracked = keywords.filter((k) => k.lists.includes(KEYWORD_LISTS[slug])).map((k) => k.key);
  const at = new Map(tracked.map((k, i) => [k, i]));
  const own = table("keyword_daily");
  const dates = [...new Set(own.rows.map((r) => String(r[0])))].sort();
  const day = new Map(dates.map((d, i) => [d, i]));
  const index: DaysIndex = { keywords: tracked, pages: [], dates, own: tracked.map(() => []), byPage: slug === TARGETED_SLUG ? [] : tracked.map(() => []) };
  const cells = (t: SnapshotTable, names: string[]) => names.map((n) => t.columns.indexOf(n));
  const [d, q, c, i, p] = cells(own, ["date", "keyword", "clicks", "impressions", "position"]);
  for (const r of own.rows) {
    const k = at.get(String(r[q]));
    if (k !== undefined) index.own[k].push([day.get(String(r[d]))!, Number(r[c]), Number(r[i]), r[p] as Num]);
  }
  if (slug !== TARGETED_SLUG) {
    const paged = table("keyword_page_daily");
    const pages = new Map<string, number>();
    const [d, q, u, c, i, p] = cells(paged, ["date", "keyword", "page", "clicks", "impressions", "position"]);
    for (const r of paged.rows) {
      const k = at.get(String(r[q]));
      if (k === undefined) continue;
      const url = String(r[u]);
      if (!pages.has(url)) pages.set(url, pages.size);
      index.byPage[k].push([day.get(String(r[d]))!, pages.get(url)!, Number(r[c]), Number(r[i]), Number(r[p])]);
    }
    index.pages = [...pages.keys()];
  }
  for (const list of [...index.own, ...index.byPage]) list.sort((a, b) => a[0] - b[0]);
  return index;
}

function buildWindows(sources: Sources, slug: KeywordSlug, days: DaysIndex): WindowsIndex {
  const windows = trackerWindows(slug === TARGETED_SLUG ? "week_thu_wed" : "rolling_30", sources.range);
  const pages = new Map<string, number>();
  const counts: WindowsIndex["counts"] = [];
  const figures = windows.map((w) => {
    const all = figuresFor(days, slug, w);
    const whole = !sources.missing.some((d) => d >= w.start && d <= w.end) && all.every((f) => isComplete(f, true));
    counts.push(whole ? countGroups(all.map((f) => rankOf(f.position, true))) : null);
    return all.map((f): WindowsIndex["figures"][number][number] => {
      if (f.page !== null && !pages.has(f.page)) pages.set(f.page, pages.size);
      return [f.position, f.average === f.position ? null : f.average, f.clicks, f.impressions, f.page === null ? null : pages.get(f.page)!];
    });
  });
  return { keywords: days.keywords, pages: [...pages.keys()], windows, counts, figures };
}

/** The columns PeopleSeries reads, for one definition. `days` lists every day with any client data. */
function buildPeople(period: SnapshotTable, daily: SnapshotTable, definition: string): PeopleIndex {
  const pick = (t: SnapshotTable, columns: string[]): SnapshotTable => {
    const [own, cells] = [t.columns.indexOf("definition"), columns.map((c) => t.columns.indexOf(c))];
    return { columns, rows: t.rows.filter((r) => r[own] === definition).map((r) => cells.map((c) => r[c])) };
  };
  const [date, own] = [daily.columns.indexOf("date"), daily.columns.indexOf("definition")];
  return {
    days: [...new Set(daily.rows.filter((r) => r[own] !== "gsc_clicks").map((r) => String(r[date])))].sort(),
    period: pick(period, ["definition", "geography", "item", "period_start", "data_through", "value"]),
    daily: pick(daily, ["date", "definition", "geography", "item", "value"]),
  };
}

export const PEOPLE_DEFINITIONS = ["acquisition_users", "organic_section_users", "ai_users", "selected_page_users", "gsc_clicks"] as const;
export type PeopleDefinition = (typeof PEOPLE_DEFINITIONS)[number];

/**
 * Smaller files made only from tables already in the snapshot, so a page reads its own category or metric
 * and nothing else. Each is built on demand: all of them when a snapshot is written, or one of them by the
 * dashboard when it meets a snapshot without these files.
 */
export function derivedFiles(sources: Sources): Map<string, () => unknown> {
  const out = new Map<string, () => unknown>();
  for (const slug of Object.keys(KEYWORD_LISTS) as KeywordSlug[]) {
    let days: DaysIndex | undefined;
    const daily = () => (days ??= buildDays(sources, slug));
    out.set(windowsFile(slug), () => buildWindows(sources, slug, daily()));
    out.set(daysFile(slug), daily);
  }
  for (const d of PEOPLE_DEFINITIONS) out.set(peopleFile(d), () => buildPeople(sources.table("client_period"), sources.table("client_daily"), d));
  return out;
}
export const DERIVED_TABLES = ["keyword_daily", "keyword_page_daily", "client_period", "client_daily"];
