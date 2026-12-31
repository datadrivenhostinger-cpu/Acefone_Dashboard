import { addDays } from "./dates";
import type { Num } from "./metrics";

/**
 * The client's "main page position". For each keyword, the page Google showed most often in the WHOLE
 * period is its main page, and the metric is that page's average position. The rule was worked out from
 * the client's tracker (213 of 213 values for 27 Nov - 26 Dec 2026); the client has not confirmed it.
 */
export const MAIN_PAGE_LISTS = ["Cloud Telephony", "AI Voice Agent", "Dialer", "Contact Center"];
/** This list keeps the keyword's own average position across all pages. */
export const TARGETED_LIST = "Targeted Keywords";
export const RANKING = { mainPage: "main_page_position", average: "keyword_average_position" } as const;

export type PageDay = { page: string; clicks: number; impressions: number; position: number };
export type MainPage = { page: string; clicks: number; impressions: number; /** Exact average for the period. */ position: number };

/** Search Console averages whole-number places, so the sum behind a stored average is a whole number too. */
export const placeSum = (r: Pick<PageDay, "impressions" | "position">) => Math.round(r.position * r.impressions);

/** Every page's totals for the period, most impressions first. Ties go to more clicks, then the address. */
export function rankPages(days: PageDay[]): MainPage[] {
  const pages = new Map<string, { clicks: number; impressions: number; places: number }>();
  for (const d of days) {
    const p = pages.get(d.page) ?? { clicks: 0, impressions: 0, places: 0 };
    p.clicks += d.clicks;
    p.impressions += d.impressions;
    p.places += placeSum(d);
    pages.set(d.page, p);
  }
  return [...pages]
    .filter(([, p]) => p.impressions > 0)
    .map(([page, { clicks, impressions, places }]) => ({ page, clicks, impressions, position: places / impressions }))
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || (a.page < b.page ? -1 : a.page > b.page ? 1 : 0));
}

/** Null when Google reported no page for the keyword, which is not the same as zero. */
export const mainPage = (days: PageDay[]): MainPage | null => rankPages(days)[0] ?? null;

/**
 * One average for a group of keywords: every appearance of every keyword's main page counts once.
 * It equals the sum of places divided by the sum of impressions, never a mean of averages.
 */
export function mainPageAverage(pages: (MainPage | null)[]): Num {
  let places = 0;
  let impressions = 0;
  for (const p of pages) {
    if (!p) continue;
    places += p.position * p.impressions;
    impressions += p.impressions;
  }
  return impressions === 0 ? null : places / impressions;
}

export type Window = { start: string; end: string };
export type TrackerWindow = "rolling_30" | "week_thu_wed";
export const TRACKER: Record<TrackerWindow, { days: number; /** 0 = Sunday */ endsOn: number }> = {
  rolling_30: { days: 30, endsOn: 6 },
  week_thu_wed: { days: 7, endsOn: 3 },
};

/** The latest whole reporting window that ends on or before a date. */
export function latestWindow(type: TrackerWindow, latest: string): Window {
  const { days, endsOn } = TRACKER[type];
  const end = addDays(latest, -((new Date(`${latest}T00:00:00Z`).getUTCDay() - endsOn + 7) % 7));
  return { start: addDays(end, 1 - days), end };
}
export const weekEarlier = ({ start, end }: Window): Window => ({ start: addDays(start, -7), end: addDays(end, -7) });

/** Every whole window inside the coverage, oldest first. Each ends a week after the one before. */
export function trackerWindows(type: TrackerWindow, coverage: Window): Window[] {
  const out: Window[] = [];
  for (let w = latestWindow(type, coverage.end); w.start >= coverage.start; w = weekEarlier(w)) out.unshift(w);
  return out;
}
