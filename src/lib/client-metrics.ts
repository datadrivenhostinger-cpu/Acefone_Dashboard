import type { Ga4Filter, GscFilter } from "./pipeline/jobs";

/**
 * The client's own reporting definitions, checked against their "2026 Tracker" on 30 December 2026.
 * They count people by how each person FIRST found the site. The older datasets count visits by how
 * each visit arrived. The two are stored under different names and must never be mixed.
 */
export const GEOGRAPHIES = {
  worldwide: "Worldwide",
  india: "India",
  united_states: "United States",
  united_kingdom: "United Kingdom",
  others: "Others",
} as const;
export type Geography = keyof typeof GEOGRAPHIES;
export const GEOGRAPHY_KEYS = Object.keys(GEOGRAPHIES) as Geography[];
export const isGeography = (value: string | undefined): value is Geography => value !== undefined && Object.hasOwn(GEOGRAPHIES, value);

/** GA4 country names. Others is asked for directly as "none of these", which keeps "(not set)". */
export const COUNTRIES: Record<string, Geography> = { India: "india", "United States": "united_states", "United Kingdom": "united_kingdom" };
export const GSC_COUNTRIES: Record<string, Geography> = { ind: "india", usa: "united_states", gbr: "united_kingdom" };

/** Exactly as in the client's Search Console link. No boundaries, no extra names. */
export const CLIENT_BRAND_REGEX = "acefone|acef|acep|ace f|ace p";

export const SECTIONS = { home: "Home Page", blog: "Blog", products: "Products", solutions: "Solutions" } as const;
export type SectionKey = keyof typeof SECTIONS;
export const SECTION_KEYS = Object.keys(SECTIONS) as SectionKey[];

/** "contains", as in GA4's table search. For Products it finds a few pages that a "starts with" rule misses. */
export function sectionFilter(section: SectionKey, field: "unifiedPagePathScreen" | "landingPage"): Ga4Filter {
  return section === "home" ? { field, exact: "/" } : { field, contains: `/${section}` };
}

/** The client follows four platforms. Copilot is ours, and is never added to their total. */
export const CLIENT_PLATFORMS = ["ChatGPT", "Perplexity", "Gemini", "Claude"] as const;
export const ALL_PLATFORMS = [...CLIENT_PLATFORMS, "Copilot"] as const;
export function clientPlatformOf(sourceMedium: string): (typeof ALL_PLATFORMS)[number] | null {
  return ALL_PLATFORMS.find((p) => sourceMedium.toLowerCase().includes(p.toLowerCase())) ?? null;
}

export const FIRST_USER_ORGANIC: Ga4Filter = { field: "firstUserPrimaryChannelGroup", values: ["Organic Search"] };
export const FIRST_USER_CHANNELS: Ga4Filter = { field: "firstUserPrimaryChannelGroup", values: ["Organic Search", "Direct"] };
export const FIRST_USER_AI: Ga4Filter = { field: "firstUserSourceMedium", regex: ALL_PLATFORMS.join("|").toLowerCase() };
export const FIRST_USER_CHATGPT: Ga4Filter = { field: "firstUserSourceMedium", contains: "chatgpt", caseSensitive: true };
export const ORGANIC_MEDIUM: Ga4Filter = { field: "sessionMedium", values: ["organic"] };
export const CLIENT_BRAND: GscFilter = { dimension: "query", operator: "includingRegex", expression: CLIENT_BRAND_REGEX };

export type Definition = {
  /** Stored in the "definition" column of client_daily and client_period. */
  id: string;
  label: string;
  source: "GA4" | "GSC";
  metric: string;
  dimensions: string;
  filters: string;
  /** Values that only sat in the client's open filter editor. They are not applied. */
  notApplied: string;
  geographies: string;
  window: string;
  aggregation: string;
  coverage: string;
  validation: string;
};

const USERS = "Exact GA4 total per period. Never add across days, countries, sections or pages: one person can be in several";
const HISTORY = "From 2025-09-01";
const ALL_GEOS = Object.values(GEOGRAPHIES).join(", ");

export const REGISTRY: Definition[] = [
  {
    id: "main_page_position",
    label: "Main Page Position",
    source: "GSC",
    metric: "position",
    dimensions: "date, query, page",
    filters: "country = India; query is exactly the keyword; web search; all devices; finalized data",
    notApplied: "No page filter. The best-ranking page and the first page alphabetically are never used",
    geographies: "India",
    window: "30 days ending Saturday, compared with the window ending seven days earlier; any dates work",
    aggregation: "For each keyword, the page with the most impressions in the whole period (ties: more clicks, then address); that page's impression-weighted average. Group average = sum of places / sum of impressions over the main pages",
    coverage: HISTORY,
    validation: "Rule worked out from the client's tracker, not confirmed by the client. Matches all 213 comparable values for 27 Nov - 26 Dec 2026. Earlier tracker columns used the first page alphabetically, so they differ",
  },
  {
    id: "keyword_average_position",
    label: "Average Google position",
    source: "GSC",
    metric: "position",
    dimensions: "date, query",
    filters: "country = India; query is exactly the keyword; web search; all devices; finalized data",
    notApplied: "No page filter",
    geographies: "India",
    window: "Targeted Keywords: Thursday to Wednesday, compared with the week before; any dates work",
    aggregation: "Impression-weighted average over all pages (Search Console by property)",
    coverage: HISTORY,
    validation: "Equals direct Search Console queries. Matches 40 of 44 targeted tracker values for 3 - 23 Dec 2026, 43 within one place",
  },
  {
    id: "acquisition_users",
    label: "People from Organic Search / Direct",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "firstUserPrimaryChannelGroup",
    filters: "firstUserPrimaryChannelGroup = Organic Search, or = Direct (two separate series, never combined); country per geography",
    notApplied: "The Direct value in the filter editor is a separate report, not a second condition on Organic",
    geographies: `${ALL_GEOS}. Others = not India, United States or United Kingdom, including (not set)`,
    window: "30 days ending Saturday (tracker weeks); calendar month (tracker months)",
    aggregation: USERS,
    coverage: HISTORY,
    validation: "Exact match in all 10 tracker weeks and all 9 tracker months. The tracker's Others row is a subtraction, so it runs 11-24 lower",
  },
  {
    id: "organic_section_users",
    label: "Organic people who viewed a website section",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "unifiedPagePathScreen (filter only, so each person counts once per section)",
    filters: "firstUserPrimaryChannelGroup = Organic Search; path = / (Home) or contains /blog, /products, /solutions; country per geography",
    notApplied: "sessionDefaultChannelGrouping = Organic Search was only in the filter editor",
    geographies: ALL_GEOS,
    window: "30 days ending Saturday",
    aggregation: `${USERS}. The tracker uses this distinct total, not a sum of page rows`,
    coverage: HISTORY,
    validation: "Exact match: Home and Blog from 2026-11-14, Products and Solutions from 2026-10-31. Earlier tracker values use organic_landing_users",
  },
  {
    id: "organic_landing_users",
    label: "Organic people whose visit started in a website section",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "landingPage (filter only)",
    filters: "As organic_section_users, but on landingPage",
    notApplied: "sessionDefaultChannelGrouping = Organic Search was only in the filter editor",
    geographies: ALL_GEOS,
    window: "Calendar month and Monday-Sunday week",
    aggregation: USERS,
    coverage: HISTORY,
    validation: "Matches the tracker's older section values: exact for Blog, Products and Solutions; Home months within 8 people, or 0.7%",
  },
  {
    id: "ai_users",
    label: "People from AI platforms",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "firstUserSourceMedium",
    filters: "firstUserSourceMedium contains chatgpt, perplexity, gemini, claude (client scope) or copilot (kept separately); country per geography",
    notApplied: "",
    geographies: ALL_GEOS,
    window: "30 days ending Saturday",
    aggregation: "A person has one first source, so platforms can be added. Never add across days or countries",
    coverage: HISTORY,
    validation: "Worldwide matches the tracker from 2026-11-14 (ChatGPT differs by 1 on 2026-11-28). Tracker weeks to 2026-11-07 are India only. Tracker months could not be reproduced",
  },
  {
    id: "selected_page_users",
    label: "Organic people by landing page",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "firstUserPrimaryChannelGroup, landingPage",
    filters: "sessionMedium = organic; Organic Search row; the 26 selected pages",
    notApplied: "",
    geographies: "Worldwide",
    window: "7 days, Sunday to Saturday",
    aggregation: "Never add across pages: one person can land on several",
    coverage: HISTORY,
    validation: "From 2026-12-12, 63 of 78 page values are exact and the rest are within 3 people. Earlier tracker weeks leave out sessionMedium = organic",
  },
  {
    id: "chatgpt_page_users",
    label: "ChatGPT people by landing page",
    source: "GA4",
    metric: "totalUsers",
    dimensions: "firstUserPrimaryChannelGroup, landingPage",
    filters: "firstUserSourceMedium contains chatgpt (case-sensitive)",
    notApplied: "sessionMedium = organic was only in the filter editor",
    geographies: "Worldwide",
    window: "7 days, Sunday to Saturday",
    aggregation: "Never add across pages",
    coverage: HISTORY,
    validation: "Stored for the switched-off ChatGPT Analysis page",
  },
  {
    id: "gsc_clicks",
    label: "Google search clicks",
    source: "GSC",
    metric: "clicks",
    dimensions: "date",
    filters: `overall: country only. client_branded: query matches ${CLIENT_BRAND_REGEX}`,
    notApplied: "",
    geographies: `${ALL_GEOS}. Worldwide and India overall clicks are reused from gsc_daily`,
    window: "30 days ending Saturday; any dates work",
    aggregation: "Clicks can be added across days. Branded % = branded clicks / overall clicks. Everything else = overall minus branded, so it includes searches Google hides",
    coverage: HISTORY,
    validation: "Clicks and impressions match every tracker week and month. Branded % matches all 10 weeks; the tracker's monthly branded % could not be reproduced. Its Branded Org Traffic row is an estimate (branded % x GA4 people), so it is not shown as measured",
  },
];

/** Datasets from before the client definitions. Kept, and still used where a page says "visits". */
export const EARLIER_DEFINITIONS: [id: string, text: string][] = [
  ["ga4_channel_daily / ga4_period traffic", "GA4 sessions by session default channel group. Worldwide. Visits, not people"],
  ["ga4_page_daily / organic_sessions", "GA4 organic sessions by landing page for the selected pages"],
  ["first_visit_organic_users", "Legacy: totalUsers with first user medium organic, www host only"],
  ["ai_daily", "GA4 sessions whose session source is an AI platform. Worldwide"],
  ["gsc_daily branded", "Stricter Acefone brand rule than the client's regex. Kept separately"],
];
