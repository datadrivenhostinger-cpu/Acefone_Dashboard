import type { Num } from "./metrics";

/**
 * Where a keyword stands, by its rounded average position. "outside" is an observed position after 100.
 * "none" means complete data without one appearance. "unavailable" means the source data is incomplete,
 * so nothing can be said. A missing position is never turned into a number such as 101.
 */
export type Rank = "p1" | "p2_3" | "p4_10" | "pg2_3" | "pg4_10" | "outside" | "none" | "unavailable";
/** Best to worst. The last one takes no part in any order. */
const ORDER: Rank[] = ["p1", "p2_3", "p4_10", "pg2_3", "pg4_10", "outside", "none"];

/** The same rounding that was matched with the client's tracker. */
export const roundedPosition = (position: number) => Math.round(position);

export function rankOf(position: Num, complete: boolean): Rank {
  if (position === null) return complete ? "none" : "unavailable";
  const place = roundedPosition(position);
  return place <= 1 ? "p1" : place <= 3 ? "p2_3" : place <= 10 ? "p4_10" : place <= 30 ? "pg2_3" : place <= 100 ? "pg4_10" : "outside";
}

export const GROUPS = {
  position1: { label: "Position 1", ranks: ["p1"], help: "Keywords whose average position rounds to 1." },
  position2to3: { label: "Position 2 & 3", ranks: ["p2_3"], help: "Keywords whose average position rounds to 2 or 3." },
  position4to10: { label: "Position 4 to 10", ranks: ["p4_10"], help: "Keywords whose average position rounds to 4 through 10." },
  page1: { label: "Page 1", ranks: ["p1", "p2_3", "p4_10"], help: "Positions 1 to 10. It already includes the three position groups before it." },
  page2to3: { label: "Page 2 & 3", ranks: ["pg2_3"], help: "Positions 11 to 30. A reporting group, not Google's own page numbers." },
  page4to10: { label: "Page 4 to 10", ranks: ["pg4_10"], help: "Positions 31 to 100. A reporting group, not Google's own page numbers." },
  notRanking: { label: "Not Ranking", ranks: ["outside", "none"], help: "Either Google reported no appearance in these dates, or the average position was after 100. Keywords with incomplete data are never counted here." },
  total: { label: "Total Keywords", ranks: [...ORDER, "unavailable"], help: "Every keyword in this category." },
} as const satisfies Record<string, { label: string; ranks: readonly Rank[]; help: string }>;
export type GroupId = keyof typeof GROUPS;
export const GROUP_IDS = Object.keys(GROUPS) as GroupId[];
/** Every group except the total, which never changes. */
export const TREND_GROUPS = GROUP_IDS.filter((id) => id !== "total");
/** Together these hold each keyword once. */
export const SEPARATE_GROUPS: GroupId[] = ["page1", "page2to3", "page4to10", "notRanking"];

export const inGroup = (id: GroupId, rank: Rank) => (GROUPS[id].ranks as readonly Rank[]).includes(rank);
export type Counts = Record<GroupId, number>;
export const countGroups = (ranks: Rank[]): Counts => Object.fromEntries(GROUP_IDS.map((id) => [id, ranks.filter((r) => inGroup(id, r)).length])) as Counts;

export type Tone = "good" | "bad" | "neutral";
/**
 * Whether a changed count is good news. The top groups and Not Ranking speak for themselves. A middle group can
 * grow because keywords climbed into it or fell into it, so it takes a colour only if every move points one way.
 */
export function groupTone(id: GroupId, pairs: { now: Rank; old: Rank }[]): Tone {
  const ranks = countGroups(pairs.map((p) => p.now))[id] - countGroups(pairs.map((p) => p.old))[id];
  if (ranks === 0 || id === "total") return "neutral";
  if (id === "position1" || id === "page1") return ranks > 0 ? "good" : "bad";
  if (id === "notRanking") return ranks > 0 ? "bad" : "good";
  const crossed = pairs.filter((p) => inGroup(id, p.now) !== inGroup(id, p.old));
  if (crossed.some((p) => p.now === "unavailable" || p.old === "unavailable")) return "neutral";
  const better = crossed.filter((p) => ORDER.indexOf(p.now) < ORDER.indexOf(p.old)).length;
  return better === crossed.length ? "good" : better === 0 ? "bad" : "neutral";
}
