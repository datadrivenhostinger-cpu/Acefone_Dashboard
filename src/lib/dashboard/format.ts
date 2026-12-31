import type { Num } from "../metrics";

export type Format = "count" | "percent" | "position" | "text" | "change" | "pct_change" | "position_change" | "rank" | "rank_change";
export const NOT_AVAILABLE = "N/A";

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

/** Stored reports keep four decimals. Rounding to four first makes a live figure print the same as a stored one. */
const twoPlaces = (value: number) => Number(value.toFixed(4)).toFixed(2);

export function formatValue(value: Num | string, format: Format): string {
  if (value === null) return NOT_AVAILABLE;
  if (typeof value === "string") return value;
  const sign = value > 0 ? "+" : "";
  switch (format) {
    case "count":
      return whole.format(value);
    case "percent":
      return `${(value * 100).toFixed(2)}%`;
    case "position":
      return twoPlaces(value);
    case "change":
      return `${sign}${whole.format(value)}`;
    case "pct_change":
      return `${sign}${(value * 100).toFixed(1)}%`;
    case "position_change":
      return `${sign}${twoPlaces(value)}`;
    // Keyword positions read as whole numbers. Every calculation still uses the exact average.
    case "rank":
      return whole.format(value);
    case "rank_change":
      return Math.abs(value) < SAME_POSITION ? "0" : Math.abs(value) < 1 ? `${sign || "-"}<1` : `${sign}${whole.format(value)}`;
    case "text":
      return String(value);
  }
}

/** Average positions closer than this count as the same. */
export const SAME_POSITION = 0.05;

/** The unrounded average behind a whole-number position, for a tooltip. */
export function exactNote(value: Num | string, format: Format): string | undefined {
  if (typeof value !== "number" || (format !== "rank" && format !== "rank_change")) return undefined;
  return format === "rank" ? `Exact average: ${twoPlaces(value)}` : `Exact change: ${value > 0 ? "+" : ""}${twoPlaces(value)}`;
}

/** KPI cards shorten large counts; tables and exports never do. */
export function formatKpi(value: Num, format: Format): string {
  return format === "count" && value !== null && value >= 100_000 ? compact.format(value) : formatValue(value, format);
}

export type Tone = "good" | "bad" | "neutral";
export type Delta = { text: string; tone: Tone; direction: "up" | "down" | null };

/** Wording and colour of a change. A lower position is better; everything else is better higher. */
export function describeDelta(current: Num, previous: Num, format: Format): Delta | null {
  if (current === null || previous === null) return null;
  const diff = current - previous;
  const tone = (up: boolean): Tone => (up ? "good" : "bad");
  if (format === "position") {
    if (Math.abs(diff) < 0.005) return { text: "No change", tone: "neutral", direction: null };
    return { text: `${Math.abs(diff).toFixed(2)} positions ${diff < 0 ? "better" : "worse"}`, tone: tone(diff < 0), direction: null };
  }
  if (format === "rank") {
    if (Math.abs(diff) < SAME_POSITION) return { text: "No change", tone: "neutral", direction: null };
    const places = Math.round(Math.abs(diff));
    const way = diff < 0 ? "better" : "worse";
    return { text: Math.abs(diff) < 1 ? `Slightly ${way}` : `${places} ${places === 1 ? "place" : "places"} ${way}`, tone: tone(diff < 0), direction: null };
  }
  if (diff === 0) return { text: "No change", tone: "neutral", direction: null };
  const direction = diff > 0 ? "up" : "down";
  if (format === "percent") {
    const points = Math.abs(diff * 100);
    return { text: points < 0.005 ? "under 0.01 pp" : `${points.toFixed(2)} pp`, tone: tone(diff > 0), direction };
  }
  if (previous === 0) return { text: "New, from zero", tone: "good", direction };
  return { text: `${Math.abs((diff / previous) * 100).toFixed(1)}%`, tone: tone(diff > 0), direction };
}

const ACRONYMS = new Set(["ai", "ivr", "trai", "dnd", "bpo", "sms", "api", "crm", "pbx", "voip", "sip", "cti", "acd", "faq", "ucaas", "ccaas", "roi", "kpi"]);

/** "/blog/what-is-ivr/" becomes "What is IVR". The path itself is always shown beside it. */
export function pageName(page: string): string {
  if (page === "(not set)") return "Landing page not recorded";
  const path = page.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "");
  const last = path.split("/").filter(Boolean).at(-1);
  if (!last) return "Home page";
  const words = last.replace(/\.\w+$/, "").split(/[-_]+/).filter(Boolean);
  const text = words.map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w)).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
