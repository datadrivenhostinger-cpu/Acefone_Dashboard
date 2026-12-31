import { addDays, subtractMonths } from "../dates";
import { latestWindow, weekEarlier } from "../main-page";
import { periodEnd } from "../periods";

export type Dates = { start: string; end: string };
export const PRESETS = {
  "previous-month": "Previous month",
  "this-month": "This month",
  "client-30": "Weekly tracker: 30 days",
  "client-7": "Weekly tracker: 7 days",
  "week-thu-wed": "Weekly tracker: Thu–Wed",
  "last-7": "Last 7 days",
  "last-30": "Last 30 days",
  "last-90": "Last 90 days",
  "last-6-months": "Last 6 months",
  "last-12-months": "Last 12 months",
  custom: "Custom range",
} as const;
export type Preset = keyof typeof PRESETS;

/** Which date choices a page offers, and what it opens on. */
export type DateRules = {
  fallback: Preset;
  hidden: Preset[];
  /** Lets the reader compare with one week earlier instead of the period just before. */
  choosesComparison?: boolean;
};
export const STANDARD_DATES: DateRules = { fallback: "previous-month", hidden: ["week-thu-wed"] };
/** Targeted keywords are reported by Thursday-Wednesday week, the categories by 30 days ending Saturday. */
export const TARGETED_DATES: DateRules = { fallback: "week-thu-wed", hidden: ["client-30", "client-7"] };
export const CATEGORY_DATES: DateRules = { fallback: "client-30", hidden: ["client-7", "week-thu-wed"], choosesComparison: true };
export const isTrackerPreset = (preset: Preset) => preset === "client-30" || preset === "week-thu-wed";

export type Selection = Dates & {
  preset: Preset;
  days: number;
  /** full: every day has data. partial: some requested days fall outside it. none: no day has data. */
  coverage: "full" | "partial" | "none";
  /** The part of the request that has data. */
  covered: Dates | null;
  coveredDays: number;
  previous: Dates | null;
  /** What the earlier period is: the one just before, or the same dates a week earlier. */
  compared: "before" | "week-earlier";
  /** Why there is no comparison. */
  noPrevious: string | null;
  /** Set when the current calendar month is still running. */
  monthToDate: boolean;
};

const ISO = /^\d{4}-\d\d-\d\d$/;
export const isDate = (value: string) => ISO.test(value) && !Number.isNaN(Date.parse(value)) && addDays(value, 0) === value;
export const daysIn = ({ start, end }: Dates) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
const monthEnd = (date: string) => periodEnd("month", `${date.slice(0, 7)}-01`);

/** Dates for a preset, counted back from the latest date with data. */
export function presetDates(preset: Exclude<Preset, "custom">, latest: string): Dates {
  const thisMonth = `${latest.slice(0, 7)}-01`;
  // The client's 30-day tracker closes every report on a Saturday.
  const rolling = latestWindow("rolling_30", latest);
  switch (preset) {
    case "client-30":
      return rolling;
    case "client-7":
      return { start: addDays(rolling.end, -6), end: rolling.end };
    case "week-thu-wed":
      return latestWindow("week_thu_wed", latest);
    case "last-7":
      return { start: addDays(latest, -6), end: latest };
    case "last-30":
      return { start: addDays(latest, -29), end: latest };
    case "last-90":
      return { start: addDays(latest, -89), end: latest };
    case "last-6-months":
      return { start: addDays(subtractMonths(latest, 6), 1), end: latest };
    case "last-12-months":
      return { start: addDays(subtractMonths(latest, 12), 1), end: latest };
    case "this-month":
      return { start: thisMonth, end: latest };
    case "previous-month": {
      // The latest complete calendar month, which is this one if its last day has data.
      if (monthEnd(latest) === latest) return { start: thisMonth, end: latest };
      const end = addDays(thisMonth, -1);
      return { start: `${end.slice(0, 7)}-01`, end };
    }
  }
}

/** Whole months compare with the same number of months before; anything else with the same number of days. */
export function previousDates({ start, end }: Dates, monthToDate = false): Dates {
  if (monthToDate) return { start: subtractMonths(start, 1), end: subtractMonths(end, 1) };
  if (start.endsWith("-01") && monthEnd(end) === end) {
    const months = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) + 1;
    return { start: subtractMonths(start, months), end: addDays(start, -1) };
  }
  return { start: addDays(start, -daysIn({ start, end })), end: addDays(start, -1) };
}

export type RangeError = { error: string };

export function resolveRange(params: { range?: string; from?: string; to?: string; compare?: string }, coverage: Dates, rules = STANDARD_DATES): Selection | RangeError {
  const asked = (params.range && Object.hasOwn(PRESETS, params.range) ? params.range : params.from || params.to ? "custom" : rules.fallback) as Preset;
  // A choice carried over from another page that this page does not offer gives way to the page's own dates.
  const preset = rules.hidden.includes(asked) ? rules.fallback : asked;
  if (params.range && !Object.hasOwn(PRESETS, params.range)) return { error: `"${params.range}" is not a known date range.` };
  let dates: Dates;
  if (preset === "custom") {
    const { from = "", to = "" } = params;
    if (!isDate(from) || !isDate(to)) return { error: "Choose a valid start and end date." };
    if (from > to) return { error: "The start date is after the end date." };
    dates = { start: from, end: to };
  } else dates = presetDates(preset, coverage.end);

  const covered = {
    start: dates.start > coverage.start ? dates.start : coverage.start,
    end: dates.end < coverage.end ? dates.end : coverage.end,
  };
  const none = covered.start > covered.end;
  const days = daysIn(dates);
  const coveredDays = none ? 0 : daysIn(covered);
  const state = none ? "none" : coveredDays === days ? "full" : "partial";
  const monthToDate = preset === "this-month" && monthEnd(dates.end) !== dates.end;
  // The client compares each 30-day report with the one from a week before, so the two overlap.
  const weekly =
    isTrackerPreset(preset) ||
    (rules.choosesComparison === true &&
      // Custom dates that are exactly one of the client's 30-day reports follow the client's comparison unless told otherwise.
      (params.compare === "week-earlier" || (params.compare !== "before" && preset === "custom" && latestWindow("rolling_30", dates.end).start === dates.start && latestWindow("rolling_30", dates.end).end === dates.end)));
  let previous: Dates | null = weekly ? weekEarlier(dates) : previousDates(dates, monthToDate);
  let noPrevious: string | null = null;
  if (state !== "full") noPrevious = "No comparison, because some selected dates have no data.";
  else if (previous.start < coverage.start) noPrevious = `No comparison, because data starts on ${formatDate(coverage.start)}.`;
  if (noPrevious) previous = null;
  return { ...dates, preset, days, coverage: state, covered: none ? null : covered, coveredDays, previous, compared: weekly ? "week-earlier" : "before", noPrevious, monthToDate };
}

const part = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T00:00:00Z`));

export const formatDate = (date: string) => part(date, { month: "short", day: "numeric", year: "numeric" });
export const formatDay = (date: string) => part(date, { month: "short", day: "numeric" });
export const formatMonth = (date: string) => part(date, { month: "long", year: "numeric" });

export function isWholeMonth({ start, end }: Dates): boolean {
  return start.endsWith("-01") && monthEnd(start) === end;
}

export function formatRange({ start, end }: Dates): string {
  if (start === end) return formatDate(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${formatDay(start)}–${Number(end.slice(8))}, ${end.slice(0, 4)}`;
  if (start.slice(0, 4) === end.slice(0, 4)) return `${formatDay(start)} – ${formatDate(end)}`;
  return `${formatDate(start)} – ${formatDate(end)}`;
}

/** "October 2026" for a whole month, dates otherwise. */
export const nameRange = (dates: Dates) => (isWholeMonth(dates) ? formatMonth(dates.start) : formatRange(dates));
