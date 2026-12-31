import { change, type GscValues, type Num } from "../metrics";
import { type GroupId, inGroup } from "../ranking";
import type { Bucket, Movement } from "./calc";
import type { RankingCard } from "./data";
import { formatValue, pageName } from "./format";
import type { KeywordRow } from "./keyword-rows";
import { formatDate } from "./ranges";

/** Plain-English facts worked out by fixed rules from the selected data. Causes are never guessed. */
export type Insight = { title: string; detail: string; tone: "good" | "bad" | "neutral" };

const count = (v: Num) => formatValue(v, "count");
const pct = (v: number) => `${Math.abs(v * 100).toFixed(1)}%`;
const many = (n: number, word: string) => (n === 1 ? word : word === "person" ? "people" : `${word}s`);
const plural = (n: number, word: string) => `${count(n)} ${many(n, word)}`;
const toneOf = (v: number): Insight["tone"] => (v > 0 ? "good" : v < 0 ? "bad" : "neutral");

/** "Search clicks rose 15.4%", with both values beneath. */
export function changeInsight(label: string, now: Num, before: Num, comparison: string | null): Insight[] {
  if (now === null || before === null || !comparison) return [];
  const { absolute, percent } = change(now, before);
  const detail = `${count(before)} in ${comparison}, ${count(now)} now.`;
  if (absolute === 0) return [{ title: `${label} did not change`, detail, tone: "neutral" }];
  const size = percent === null ? "from zero" : Math.abs(percent) < 0.0005 ? "slightly" : pct(percent);
  return [{ title: `${label} ${absolute! > 0 ? "rose" : "fell"} ${size}`, detail, tone: toneOf(absolute!) }];
}

function positionInsight(now: Num, before: Num, detail: string, format: "position" | "rank" = "position", label = "Average Google position"): Insight[] {
  if (now === null || before === null || Math.abs(now - before) < 0.05) return [];
  const better = now < before;
  const [from, to] = [formatValue(before, format), formatValue(now, format)];
  return [
    {
      title: `${label} ${better ? "improved" : "slipped"} ${from === to ? `slightly, staying near ${to}` : `from ${from} to ${to}`}`,
      detail,
      tone: better ? "good" : "bad",
    },
  ];
}

export type SearchInput = {
  current: GscValues;
  previous: GscValues | null;
  comparison: string | null;
  /** Clicks by the client's brand rule. "other" is everything else, including searches Google hides. */
  brand: { current: { branded: Num; other: Num }; previous: { branded: Num; other: Num } | null };
  days: Bucket[];
};

/** Two to five statements for Search Metrics. */
export function searchInsights({ current, previous, comparison, brand, days }: SearchInput): Insight[] {
  if (!current.clicks || !current.impressions || current.ctr === null) return [];
  const out = changeInsight("Search clicks", current.clicks, previous?.clicks ?? null, comparison);
  if (previous?.impressions && previous.ctr !== null) {
    const shown = change(current.impressions, previous.impressions).percent!;
    out.push({
      title: `Acefone appeared in search ${pct(shown)} ${shown >= 0 ? "more" : "less"} often`,
      detail: `The share of those appearances that led to a click went from ${formatValue(previous.ctr, "percent")} to ${formatValue(current.ctr, "percent")}.`,
      tone: toneOf(shown),
    });
    out.push(...positionInsight(current.position, previous.position, "A lower number is better. This average also moves when Acefone appears for a different mix of searches."));
    const changes = (["branded", "other"] as const).map((s) => ({
      name: s === "branded" ? "Searches that mention Acefone" : "All other searches",
      change: (brand.current[s] ?? 0) - (brand.previous?.[s] ?? 0),
    }));
    const [largest, other] = Math.abs(changes[0].change) >= Math.abs(changes[1].change) ? changes : [changes[1], changes[0]];
    if (largest.change !== 0) {
      out.push({
        title: `${largest.name} changed most: ${formatValue(largest.change, "change")} clicks`,
        detail: `${other.name}: ${formatValue(other.change, "change")}. Searches Google hides count under "all other".`,
        tone: toneOf(largest.change),
      });
    }
  }
  const { branded } = brand.current;
  if (!previous && branded !== null) {
    out.push({ title: `${pct(branded / current.clicks)} of clicks came from searches that mention Acefone`, detail: "Google hides some searches, so the true share can be higher.", tone: "neutral" });
  }
  const real = days.filter((d) => d.values.clicks !== null);
  if (real.length >= 7) {
    const best = real.reduce((a, b) => (b.values.clicks! > a.values.clicks! ? b : a));
    out.push({ title: `The busiest day was ${formatDate(best.start)}`, detail: `It brought ${count(best.values.clicks)} clicks. The daily average was ${count(current.clicks / real.length)}.`, tone: "neutral" });
  }
  return out;
}

export type KeywordFact = {
  name: string;
  movement: Movement;
  gain: Num;
  /** Clicks and appearances belong to the keyword. The position is whichever ranking the page reports. */
  now: GscValues;
  old: GscValues | null;
  /** The main page on each side, where the ranking is main page position. */
  mainPage?: { now: string | null; old: string | null };
};
/** True only when both periods have a main page and they differ. */
export const mainPageChanged = ({ mainPage }: Pick<KeywordFact, "mainPage">): boolean => Boolean(mainPage?.now && mainPage.old && mainPage.now !== mainPage.old);

/**
 * The most important keywords first: those Acefone appeared for most often in the CURRENT period.
 * Ties go to more clicks, then the alphabet, so the order never changes between visits. The earlier
 * period plays no part, which keeps one and the same set of keywords on both sides of a comparison.
 */
export const byImportance = <K extends { name: string; now: Pick<GscValues, "clicks" | "impressions"> }>(facts: K[]): K[] =>
  [...facts].sort(
    (a, b) => (b.now.impressions ?? -1) - (a.now.impressions ?? -1) || (b.now.clicks ?? -1) - (a.now.clicks ?? -1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );

/** Keywords that moved one way, most important first. Ones without a position in both periods are left out. */
export const moved = (facts: KeywordFact[], movement: "improved" | "declined"): KeywordFact[] => byImportance(facts.filter((k) => k.movement === movement));

export function keywordInsights(facts: KeywordFact[], total: GscValues, before: GscValues | null, comparison: string | null, isMainPage = false): Insight[] {
  if (!before || !comparison) return [];
  const [up, down] = [moved(facts, "improved"), moved(facts, "declined")];
  const out: Insight[] = [];
  if (up.length + down.length > 0) {
    out.push({
      title: up.length === down.length ? "As many keywords improved as slipped" : up.length > down.length ? "More keywords improved than slipped" : "More keywords slipped than improved",
      detail: `${count(up.length)} improved and ${count(down.length)} slipped since ${comparison}.`,
      tone: toneOf(up.length - down.length),
    });
  }
  out.push(
    ...(isMainPage
      ? positionInsight(total.position, before.position, "This is the average of every keyword's main page. Pages that appear more often count for more.", "rank", "Main page position")
      : positionInsight(total.position, before.position, "This is the average across the list. Keywords that appear more often count for more.", "rank")),
  );
  for (const [[top], word] of [[up, "improved"], [down, "slipped"]] as const) {
    if (!top) continue;
    const [from, to] = [formatValue(top.old!.position, "rank"), formatValue(top.now.position, "rank")];
    out.push({
      title: `Top keyword that ${word}: ${top.name}`,
      detail: `${from === to ? `A small move. Its position is still about ${to}.` : `Position ${from} to ${to}.`}${mainPageChanged(top) ? " Its main page changed, so this compares two different pages." : ""}`,
      tone: word === "improved" ? "good" : "bad",
    });
  }
  return out;
}

const NOTHING: GscValues = { clicks: null, impressions: null, ctr: null, position: null };

/** What changed on a keyword page: how the ranking groups shifted, then which keywords moved. */
export function rankingInsights(facts: KeywordFact[], rows: KeywordRow[], cards: RankingCard[], comparison: string | null, isMainPage: boolean): Insight[] {
  if (!comparison || cards.some((c) => c.old === null)) return [];
  const card = (id: GroupId) => cards.find((c) => c.id === id)!;
  const crossed = (id: GroupId) => [true, false].map((into) => rows.filter((r) => inGroup(id, r.ranks[0]) === into && inGroup(id, r.ranks[1]!) !== into).length);
  const [page1, missing] = [card("page1"), card("notRanking")];
  const [onto, off] = crossed("page1");
  const moves = (name: string, { now, old }: RankingCard) => (now === old ? `${name} is unchanged at ${count(now)}` : `${name} went from ${count(old)} to ${count(now)}`);
  const [outside, none] = (["outside", "none"] as const).map((rank) => rows.filter((r) => r.ranks[0] === rank).length);
  return [
    { title: moves("Page 1 keywords", page1), detail: `${count(onto)} moved onto Page 1 and ${count(off)} dropped off since ${comparison}.`, tone: page1.tone },
    // Without totals this gives only the movement of single keywords.
    ...keywordInsights(facts, NOTHING, NOTHING, comparison, isMainPage),
    { title: moves("Not Ranking", missing), detail: `${count(none)} had no observed ranking and ${count(outside)} averaged outside the top 100.`, tone: missing.tone },
  ];
}

/** Share of all visits, compared in percentage points. */
export function shareInsight(label: string, now: Num, before: Num): Insight[] {
  if (now === null) return [];
  const title = `${label} made up ${formatValue(now, "percent")} of all visits`;
  if (before === null) return [{ title, detail: "There is no earlier period to compare with.", tone: "neutral" }];
  const points = (now - before) * 100;
  const moved = Math.abs(points) < 0.005 ? "The same as before." : `${Math.abs(points).toFixed(2)} percentage points ${points > 0 ? "higher" : "lower"} than before (${formatValue(before, "percent")}).`;
  // A share falls when other sources grow, so on its own it is neither good nor bad.
  return [{ title, detail: moved, tone: "neutral" }];
}

export function peakInsight(days: Bucket[], key: string, noun: string): Insight[] {
  const real = days.filter((d) => d.values[key] !== null);
  if (real.length < 7) return [];
  const best = real.reduce((a, b) => (b.values[key]! > a.values[key]! ? b : a));
  if (!best.values[key]) return [];
  const average = real.reduce((a, d) => a + d.values[key]!, 0) / real.length;
  return [{ title: `The busiest day was ${formatDate(best.start)}`, detail: `It brought ${plural(best.values[key]!, noun)}. The daily average was ${count(average)}.`, tone: "neutral" }];
}

export type Mover = { name: string; now: number; before: number; change: number; percent: Num };

/** Splits compared values into what rose and what fell, largest change first. Missing values are left out. */
export function movers(rows: { name: string; now: Num; before: Num }[]): { gain: Mover[]; loss: Mover[] } {
  const all = rows.flatMap(({ name, now, before }) => {
    if (now === null || before === null) return [];
    const { absolute, percent } = change(now, before);
    return [{ name, now, before, change: absolute!, percent }];
  });
  return {
    gain: all.filter((r) => r.change > 0).sort((a, b) => b.change - a.change),
    loss: all.filter((r) => r.change < 0).sort((a, b) => a.change - b.change),
  };
}

export function moverInsights({ gain, loss }: { gain: Mover[]; loss: Mover[] }, noun: string, isPage = true): Insight[] {
  const say = (r: Mover | undefined, up: boolean): Insight[] =>
    r
      ? [
          {
            title: `${up ? "Biggest gain" : "Biggest loss"}: ${isPage ? pageName(r.name) : r.name}`,
            detail: `${count(Math.abs(r.change))} ${up ? "more" : "fewer"} ${many(Math.abs(r.change), noun)} (${count(r.before)} to ${count(r.now)}).`,
            tone: up ? "good" : "bad",
          },
        ]
      : [];
  return [...say(gain[0], true), ...say(loss[0], false)];
}
