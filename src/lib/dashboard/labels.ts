import type { CLIENT_PLATFORMS, SectionKey } from "../client-metrics";

/** Section names as the client's tracker writes them. The figures are GA4 total users, not sessions. */
export const SECTION_TRAFFIC: Record<SectionKey, string> = {
  home: "Organic Homepage Traffic",
  blog: "Organic Blog Traffic",
  products: "Organic Products Traffic",
  solutions: "Organic Solutions Traffic",
};

/** The AI platforms shown, in the order the client asked for. */
export const AI_CARDS = ["ChatGPT", "Perplexity", "Claude", "Gemini"] as const satisfies readonly (typeof CLIENT_PLATFORMS)[number][];
