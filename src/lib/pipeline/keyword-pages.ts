import { addDays } from "../dates";
import { MAIN_PAGE_LISTS, type MainPage, mainPage, type PageDay, placeSum, RANKING, TARGETED_LIST, type TrackerWindow, trackerWindows } from "../main-page";
import { type Num, positionImprovement } from "../metrics";
import type { TrackedKeyword } from "../references";
import { keywordPatterns } from "../rules";
import type { Cell, Table } from "./datasets";
import type { GscResult } from "./fetch";
import type { GscJob, Range } from "./jobs";

const CHUNK_DAYS = 91;
export type KeywordPageInputs = { spans: Range[]; gsc: Map<string, GscResult> };

/** Keywords that need page detail, each once, however many categories share it. */
export const pageKeywordKeys = (keywords: TrackedKeyword[]): string[] =>
  [...new Set(keywords.filter((k) => k.lists.some((l) => MAIN_PAGE_LISTS.includes(l))).map((k) => k.key))];

/** Keyword and page rows by day for India. Grouping by page makes Search Console count each page on its own. */
export function keywordPageJobs(span: Range, keys: string[]): GscJob[] {
  const out: GscJob[] = [];
  const patterns = keywordPatterns(keys);
  for (let from = span.start; from <= span.end; from = addDays(from, CHUNK_DAYS)) {
    const last = addDays(from, CHUNK_DAYS - 1);
    patterns.forEach((expression, i) =>
      out.push({
        id: `gsc/keyword-pages-${span.end}-${from}-${i + 1}`,
        start: from,
        end: last < span.end ? last : span.end,
        dimensions: ["date", "query", "page"],
        filters: [
          { dimension: "country", operator: "equals", expression: "ind" },
          { dimension: "query", operator: "includingRegex", expression },
        ],
      }),
    );
  }
  return out;
}

const round = (value: Num, digits = 4): Num => (value === null ? null : Number(value.toFixed(digits)));
const text = (a: Cell, b: Cell) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

/** A later collection replaces every date it covers, so revised days never leave a duplicate behind. */
export function buildKeywordPages(input: KeywordPageInputs, keywords: TrackedKeyword[]): Table {
  const keys = pageKeywordKeys(keywords);
  const rows = input.spans.flatMap((span, i) => {
    const later = input.spans.slice(i + 1);
    return keywordPageJobs(span, keys)
      .flatMap((job) => input.gsc.get(job.id)!.rows)
      .filter((r) => !later.some((s) => r.keys[0] >= s.start && r.keys[0] <= s.end))
      .map((r): Cell[] => [r.keys[0], "india", r.keys[1], r.keys[2], r.clicks, r.impressions, round(r.position)]);
  });
  return { name: "keyword_page_daily", rows: rows.sort((a, b) => text(a[0], b[0]) || text(a[2], b[2]) || text(a[3], b[3])) };
}

/** Rows of one table grouped by keyword, then date. */
export function byKeywordAndDate<T>(rows: Cell[][], keywordAt: number, value: (row: Cell[]) => T): Map<string, Map<string, T[]>> {
  const out = new Map<string, Map<string, T[]>>();
  for (const row of rows) {
    const keyword = String(row[keywordAt]);
    let dates = out.get(keyword);
    if (!dates) out.set(keyword, (dates = new Map()));
    const list = dates.get(String(row[0]));
    if (list) list.push(value(row));
    else dates.set(String(row[0]), [value(row)]);
  }
  return out;
}
export function within<T>(dates: Map<string, T[]> | undefined, { start, end }: Range): T[] {
  const out: T[] = [];
  if (dates) for (let d = start; d <= end; d = addDays(d, 1)) out.push(...(dates.get(d) ?? []));
  return out;
}

type Average = { clicks: number; impressions: number; position: number } | null;
/** The keyword's own average, over all pages. */
function average(days: PageDay[]): Average {
  const sum = { clicks: 0, impressions: 0, places: 0 };
  for (const d of days) {
    sum.clicks += d.clicks;
    sum.impressions += d.impressions;
    sum.places += placeSum(d);
  }
  return sum.impressions === 0 ? null : { clicks: sum.clicks, impressions: sum.impressions, position: sum.places / sum.impressions };
}

/**
 * The client's keyword reports, one row per keyword and reporting window: 30 days ending Saturday for the
 * four categories (main page position) and Thursday-Wednesday weeks for the targeted list (keyword average).
 * Each window is compared with the one a week earlier, and its main page is chosen on its own.
 */
export function buildKeywordTracker(raw: Table[], keywords: TrackedKeyword[], coverage: Range): Table[] {
  const pageRows = raw.find((t) => t.name === "keyword_page_daily")?.rows;
  if (!pageRows) return [];
  const pages = byKeywordAndDate(pageRows, 2, (r): PageDay => ({ page: r[3] as string, clicks: r[4] as number, impressions: r[5] as number, position: r[6] as number }));
  const daily = byKeywordAndDate(raw.find((t) => t.name === "keyword_daily")!.rows, 2, (r): PageDay => ({ page: "", clicks: r[3] as number, impressions: r[4] as number, position: r[5] as number }));

  const out: Cell[][] = [];
  const add = (type: TrackerWindow, definition: string, tracked: TrackedKeyword[]) => {
    const isMain = definition === RANKING.mainPage;
    const windows = trackerWindows(type, coverage);
    const before = new Map<string, { main: MainPage | null; own: Average }>();
    windows.forEach((w, i) => {
      for (const k of tracked) {
        const now = { main: isMain ? mainPage(within(pages.get(k.key), w)) : null, own: average(within(daily.get(k.key), w)) };
        const old = before.get(k.key);
        before.set(k.key, now);
        const [position, previous] = isMain ? [now.main?.position ?? null, old?.main?.position ?? null] : [now.own?.position ?? null, old?.own?.position ?? null];
        const chosen = isMain ? now.main : now.own;
        out.push([
          type,
          w.start,
          w.end,
          w.end,
          "complete",
          "india",
          k.originals[0],
          k.lists.join("; "),
          definition,
          now.main?.page ?? null,
          chosen?.clicks ?? null,
          chosen?.impressions ?? null,
          round(position),
          i === 0 ? null : (old?.main?.page ?? null),
          round(previous),
          round(positionImprovement(position, previous)),
          isMain ? (now.main && old?.main ? (now.main.page === old.main.page ? "same page" : "main page changed") : "cannot compare") : "not applicable",
          isMain ? (now.main ? "most impressions in the period" : "no page data") : "not applicable",
          now.own?.clicks ?? null,
          now.own?.impressions ?? null,
          round(now.own?.position ?? null),
        ]);
      }
    });
  };
  add("rolling_30", RANKING.mainPage, keywords.filter((k) => k.lists.some((l) => MAIN_PAGE_LISTS.includes(l))));
  add("week_thu_wed", RANKING.average, keywords.filter((k) => k.lists.includes(TARGETED_LIST)));
  return [{ name: "keyword_tracker", rows: out.sort((a, b) => text(a[1], b[1]) || text(a[0], b[0]) || text(a[6], b[6])) }];
}
