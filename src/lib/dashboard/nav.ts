import { KEYWORD_LISTS, type KeywordSlug } from "../keyword-lists";
import { FEATURES, isDisabledRoute } from "./features";

export const KEYWORD_PAGES = KEYWORD_LISTS;
export type KeywordPage = KeywordSlug;

export type NavIcon = "search" | "chart" | "sparkle" | "report" | "settings";
export type NavGroup = { title: string; icon: NavIcon; href?: string; items: { title: string; href: string }[] };

const ALL: NavGroup[] = [
  {
    title: "Keywords",
    icon: "search",
    items: Object.entries(KEYWORD_PAGES).map(([slug, title]) => ({ title, href: `/keywords/${slug}` })),
  },
  {
    title: "Traffic",
    icon: "chart",
    items: [
      { title: "Search Metrics", href: "/traffic/search-metrics" },
      { title: "Organic Traffic", href: "/traffic/organic" },
      { title: "Direct Traffic", href: "/traffic/direct" },
      { title: "Selected Pages", href: "/traffic/selected-pages" },
    ],
  },
  {
    title: "LLM & Visibility",
    icon: "sparkle",
    items: [
      { title: "AI Search Traffic", href: "/visibility/ai-search" },
      { title: "ChatGPT Analysis", href: "/visibility/chatgpt" },
    ],
  },
  {
    title: "Reports",
    icon: "report",
    items: [
      { title: "Weekly Report", href: "/reports/weekly" },
      { title: "Monthly Report", href: "/reports/monthly" },
    ],
  },
  { title: "Data & Automation Settings", icon: "settings", href: "/settings", items: [] },
];

/** Navigation without switched-off features. */
export function navFor(features = FEATURES): NavGroup[] {
  return ALL.map((group) => ({ ...group, items: group.items.filter((item) => !isDisabledRoute(item.href, features)) })).filter(
    (group) => group.items.length > 0 || (group.href && !isDisabledRoute(group.href, features)),
  );
}
export const NAV = navFor();
