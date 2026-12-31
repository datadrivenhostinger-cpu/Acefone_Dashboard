import { KEYWORD_LISTS } from "../keyword-lists";

/**
 * Every data source the dashboard knows. To add one: describe it here, set `connected` once its data is in the
 * snapshot, and list it for the pages that use it below. The report header needs no change.
 */
export const SOURCES = {
  gsc: { label: "GSC", name: "Google Search Console", connected: true, zone: "Pacific time", detail: "Finalized web-search data." },
  ga4: { label: "GA4", name: "Google Analytics 4", connected: true, zone: "India time", detail: "Dates GA4 has finished processing." },
  semrush: { label: "Semrush", name: "Semrush", connected: false },
  ahrefs: { label: "Ahrefs", name: "Ahrefs", connected: false },
} as const;

export type SourceId = keyof typeof SOURCES;
/** Sources that have data. Only these can be behind a report. */
export type ConnectedSource = { [K in SourceId]: (typeof SOURCES)[K]["connected"] extends true ? K : never }[SourceId];

const SEARCH: SourceId[] = ["gsc", "semrush", "ahrefs"];
const ANALYTICS: SourceId[] = ["ga4"];

/** What each page's Source menu offers. The first is the page's own source. */
export const PAGE_SOURCES: Record<string, SourceId[]> = {
  ...Object.fromEntries(Object.keys(KEYWORD_LISTS).map((slug) => [`/keywords/${slug}`, SEARCH])),
  "/traffic/search-metrics": SEARCH,
  "/traffic/organic": ANALYTICS,
  "/traffic/direct": ANALYTICS,
  "/traffic/selected-pages": ANALYTICS,
  "/visibility/ai-search": ANALYTICS,
};
