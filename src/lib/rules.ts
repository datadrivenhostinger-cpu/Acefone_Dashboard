import rules from "../../config/rules.json";

export { rules };

export type Platform = keyof typeof rules.aiPlatforms;
export const PLATFORMS = Object.keys(rules.aiPlatforms) as Platform[];

/** The same pattern is sent to Search Console with (?i), so both sides ignore case. */
export function isBranded(query: string): boolean {
  return new RegExp(rules.brandPattern, "i").test(query);
}

export function platformOf(source: string): Platform | null {
  return PLATFORMS.find((p) => new RegExp(rules.aiPlatforms[p], "i").test(source)) ?? null;
}

/** One GA4 regex covering every AI platform, so totals and platforms share a definition. */
export const AI_SOURCE_PATTERN = PLATFORMS.map((p) => rules.aiPlatforms[p]).join("|");

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Exact-match patterns for keywords, split to fit Search Console's 4,096-character filter limit. */
export function keywordPatterns(keys: string[], maxLength = 3900): string[] {
  const batches: string[][] = [[]];
  for (const key of keys.map(escapeRegex)) {
    const batch = batches.at(-1)!;
    if (batch.length > 0 && [...batch, key].join("|").length > maxLength) batches.push([key]);
    else batch.push(key);
  }
  return batches.filter((b) => b.length > 0).map((b) => `^(${b.join("|")})$`);
}
