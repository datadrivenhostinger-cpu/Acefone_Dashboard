import type { ReactNode } from "react";
import type { Granularity } from "@/lib/dashboard/calc";
import { type DateRules, type Dates, daysIn, formatDate, formatRange, isTrackerPreset, resolveRange, type Selection, STANDARD_DATES } from "@/lib/dashboard/ranges";
import { type ConnectedSource, SOURCES } from "@/lib/dashboard/sources";
import { getManifest } from "@/lib/dashboard/store";
import type { GscValues } from "@/lib/metrics";
import type { Manifest } from "@/lib/pipeline/snapshot";
import type { Metric } from "../trend-chart";
import { QuerySelect } from "../toolbar";
import { comparisonName, ComparisonNotice, DateControl, describePeriod, Frame, RangeNotices } from "../frame";
import { type Kpi, Unavailable } from "../ui";

export type Query = Record<string, string | string[] | undefined>;
export type SearchParams = Promise<Query>;
export const one = (query: Query, name: string): string | undefined => {
  const value = query[name];
  return Array.isArray(value) ? value[0] : value;
};

export type RangeContext = {
  manifest: Manifest;
  selection: Selection;
  /** The dates that have data. Every figure uses these. */
  current: Dates;
  previous: Dates | null;
  comparison: string | null;
};

type Props = {
  query: Query;
  title: string;
  source: ConnectedSource;
  geography: string;
  definitions: [string, string][];
  controls?: ReactNode;
  footer?: string;
  /** false: the page shows no change against an earlier period, so none is mentioned. */
  compares?: boolean;
  /** Date choices that differ from the standard ones. */
  dates?: DateRules;
  children: (context: RangeContext) => ReactNode;
};

/** A report driven by the date picker. It handles bad dates and missing coverage for every page. */
export async function RangePage({ query, source, controls, dates = STANDARD_DATES, compares = true, children, ...frame }: Props) {
  const manifest = await getManifest();
  const coverage = manifest?.range[source];
  const resolved = coverage && resolveRange({ range: one(query, "range"), from: one(query, "from"), to: one(query, "to"), compare: one(query, "compare") }, coverage, dates);
  const selection = resolved && !("error" in resolved) ? (compares ? resolved : { ...resolved, previous: null }) : null;
  const comparison = selection && comparisonName(selection);
  return (
    <Frame
      {...frame}
      source={source}
      manifest={manifest}
      period={selection ? describePeriod(selection) : "No valid period selected"}
      comparison={comparison}
      controls={
        coverage && (
          <>
            {controls}
            {dates.choosesComparison && selection && !isTrackerPreset(selection.preset) && (
              <QuerySelect
                name="compare"
                label="Compare with"
                value={selection.compared}
                options={[
                  { value: "before", label: "Period before" },
                  { value: "week-earlier", label: "One week earlier" },
                ]}
              />
            )}
            <DateControl selection={selection} coverage={coverage} hidden={dates.hidden} />
          </>
        )
      }
    >
      {resolved && "error" in resolved && (
        <Unavailable title="These dates cannot be used">
          {resolved.error} Data covers {formatDate(coverage!.start)} to {formatDate(coverage!.end)}.
        </Unavailable>
      )}
      {selection && coverage && <RangeNotices selection={selection} coverage={coverage} />}
      {selection && dates !== STANDARD_DATES && <ComparisonNotice selection={selection} />}
      {selection?.coverage === "none" && (
        <Unavailable title="No data for these dates">
          {SOURCES[source].name} data covers {formatDate(coverage!.start)} to {formatDate(coverage!.end)}. {formatRange(selection)} is outside that.
        </Unavailable>
      )}
      {manifest && selection?.covered && children({ manifest, selection, current: selection.covered, previous: selection.previous, comparison })}
    </Frame>
  );
}

export function startGranularity(dates: Dates): Granularity {
  const days = daysIn(dates);
  return days <= 45 ? "day" : days <= 200 ? "week" : "month";
}

export const POSITION_NOTE: [string, string] = [
  "Average Google position",
  "Where Acefone appears in Google results on average, according to Search Console, weighted by how often each search shows it. Lower is better. It is not a live rank check.",
];
export const MAIN_PAGE_NOTE: [string, string] = [
  "Main page position",
  "The average Google position of the page receiving the most impressions for this keyword during the selected period. Lower is better.",
];
export const CTR_NOTE: [string, string] = ["Click-through rate (CTR)", "How often someone who saw Acefone in Google Search went on to click."];
export const CLICKS_NOTE: [string, string] = ["Search clicks", "Times someone clicked through to the website from Google Search, according to Search Console."];
export const IMPRESSIONS_NOTE: [string, string] = ["Search impressions", "Times Acefone appeared in Google Search results, whether or not anyone clicked."];
export const NA_NOTE: [string, string] = ["N/A", "The source returned no data, or there is nothing to compare with. It does not mean zero."];
export const SESSIONS_NOTE: [string, string] = ["Visits (sessions)", "GA4 calls a visit a session. One person can make several visits."];

export const SEARCH_METRICS: Metric[] = [
  { key: "clicks", label: "Search clicks", format: "count" },
  { key: "impressions", label: "Impressions", format: "count" },
  { key: "ctr", label: "Click-through rate", format: "percent" },
  { key: "position", label: "Google position", format: "position" },
];

/** The four search figures as cards, in the same words on every page. */
export const searchKpis = (now: GscValues, before: GscValues | null): Kpi[] => [
  { label: CLICKS_NOTE[0], help: CLICKS_NOTE[1], value: now.clicks, previous: before?.clicks, format: "count" },
  { label: IMPRESSIONS_NOTE[0], help: IMPRESSIONS_NOTE[1], value: now.impressions, previous: before?.impressions, format: "count" },
  { label: "Click-through rate", help: CTR_NOTE[1], value: now.ctr, previous: before?.ctr, format: "percent" },
  { label: POSITION_NOTE[0], help: POSITION_NOTE[1], value: now.position, previous: before?.position, format: "position" },
];
