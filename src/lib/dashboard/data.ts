import "server-only";
import type { KeywordSlug } from "../keyword-lists";
import { type DaysIndex, daysFile, figuresFor, isComplete, type KeywordFigures, type PeopleDefinition, type PeopleIndex, peopleFile, type WindowsIndex, windowsFile } from "../pipeline/derived";
import { positionImprovement, ratio } from "../metrics";
import { type Counts, countGroups, GROUP_IDS, type GroupId, groupTone, type Rank, rankOf, type Tone } from "../ranking";
import { ClickSeries, once, PeopleSeries, positionMovement } from "./calc";
import { googleReports, periodStore, propertyName } from "../custom-periods/adapters";
import { type ExactDefinition, ExactPeriods, implausible, type Problem, type Saved, unitsFor } from "../custom-periods/core";
import type { Geography } from "../client-metrics";
import { hosted } from "../hosting";
import { byImportance, type KeywordFact } from "./insights";
import type { KeywordRow } from "./keyword-rows";
import type { Dates } from "./ranges";
import { getManifest, loadDerived, loadLists, loadTable, remember } from "./store";

/** What pages ask for, by meaning. Files, indexes and caching stay behind these functions. */

export type People = Pick<PeopleSeries, "has" | "value">;

/** People counted by the client's definitions. Reads only the definitions a page names. */
export async function loadPeople(...definitions: PeopleDefinition[]): Promise<People> {
  const parts = await Promise.all(definitions.map((d) => loadDerived<PeopleIndex>(peopleFile(d))));
  const series = new Map<string, PeopleSeries>(parts.map((p, i) => [definitions[i], once(p, "people", () => new PeopleSeries(p.period, p.daily, p.days))]));
  const of = (definition: string) => {
    const found = series.get(definition);
    if (!found) throw new Error(`"${definition}" was not loaded for this page.`);
    return found;
  };
  return { has: (definition, dates) => of(definition).has(definition, dates), value: (definition, ...rest) => of(definition).value(definition, ...rest) };
}

export type Need = { definition: ExactDefinition; geographies: readonly Geography[] };
export type Totals = { people: People; problem: Problem | null; olderThan: string | null };
/** `later` is set when Google is being asked for a period nobody has looked at before. It never rejects. */
export type ExactPeople = Totals & { later: Promise<Totals> | null };

let service: { pages: string; periods: ExactPeriods } | null = null;
let adapters = { property: propertyName, store: periodStore(), run: googleReports };
/** Swaps Google and the disk for fakes in tests. */
export function replaceAdapters(next: Partial<typeof adapters>) {
  adapters = { ...adapters, ...next };
  service = null;
}
export const customPeriodStats = () => service?.periods.stats ?? null;

function periodsFor(pages: string[]): ExactPeriods {
  const list = JSON.stringify(pages);
  if (service?.pages !== list) {
    service = {
      pages: list,
      periods: new ExactPeriods({
        ...adapters,
        pages,
        separateRequests: hosted,
        log: (message) => process.env.NODE_TEST_CONTEXT || console.warn(`Custom period: ${message}`),
      }),
    };
  }
  return service.periods;
}

/** Adds retrieved totals to the snapshot's own. The snapshot always wins, so validated values never move. */
function combine(base: People, saved: Saved[]): People {
  const extra = new Map(saved.flatMap((s) => s.values.map(([geography, item, value]): [string, number] => [`${s.definition}|${geography}|${item}|${s.start}|${s.end}`, value])));
  const get = (definition: string, geography: string, item: string, dates: Dates) => extra.get(`${definition}|${geography}|${item}|${dates.start}|${dates.end}`) ?? null;
  return { has: base.has, value: (definition, geography, item, dates) => base.value(definition, geography, item, dates) ?? (dates && get(definition, geography, item, dates)) };
}

/** People for whole periods, whatever the dates: from the snapshot, then saved results, then GA4 itself. */
export async function loadExactPeople(needs: Need[], { current, previous }: { current: Dates; previous: Dates | null }): Promise<ExactPeople> {
  const base = await loadPeople(...needs.map((n) => n.definition));
  const periods = previous ? [current, previous] : [current];
  const open = needs.flatMap((n) => periods.filter((dates) => !base.has(n.definition, dates)).map((dates) => ({ ...n, dates })));
  if (open.length === 0) return { people: base, problem: null, olderThan: null, later: null };

  const [manifest, { pages }] = await Promise.all([getManifest(), loadLists()]);
  const { version, range } = manifest!;
  if (periods.some((d) => d.start > d.end || d.start < range.ga4.start || d.end > range.ga4.end)) throw new Error("Those dates are outside the stored history.");
  const service = periodsFor(pages);
  const units = open.flatMap((o) => unitsFor(pages, o.definition, o.geographies, [o.dates]));
  const { found, missing } = await service.known(units, version);
  const people = combine(base, found);
  if (missing.length === 0) return { people, problem: null, olderThan: null, later: null };
  const check = ({ family, dates }: (typeof units)[number], values: Saved["values"]) => implausible(values, dates, (geography, item, date) => base.value(family.definition, geography, item, { start: date, end: date }));
  const later = service.retrieve(missing, version, check).then((r) => ({ people: combine(base, [...found, ...r.found]), problem: r.problem, olderThan: r.olderThan }));
  return { people, problem: null, olderThan: null, later };
}

export async function loadClicks(): Promise<ClickSeries> {
  const [gsc, client] = await Promise.all([loadTable("gsc_daily"), loadDerived<PeopleIndex>(peopleFile("gsc_clicks"))]);
  return once(client, "clicks", () => new ClickSeries(gsc, client.daily));
}

type Figures = { keywords: string[]; figures: KeywordFigures[] };

/** Whole reporting windows are read ready-made. Any other dates are worked out from the category's daily rows. */
const loadFigures = (slug: KeywordSlug, dates: Dates): Promise<Figures> =>
  remember(["figures", slug, dates.start, dates.end], async () => {
    const index = await loadDerived<WindowsIndex>(windowsFile(slug));
    const at = index.windows.findIndex((w) => w.start === dates.start && w.end === dates.end);
    if (at >= 0) {
      return {
        keywords: index.keywords,
        figures: index.figures[at].map(([position, average, clicks, impressions, page]) => ({ position, average: average ?? position, clicks, impressions, page: page === null ? null : index.pages[page] })),
      };
    }
    const days = await loadDerived<DaysIndex>(daysFile(slug));
    return { keywords: days.keywords, figures: figuresFor(days, slug, dates) };
  });

export type RankingCard = { id: GroupId; now: number; old: number | null; tone: Tone };
export type KeywordView = {
  /** Most shown keywords first, by the current period only. Impressions stay on the server. */
  facts: KeywordFact[];
  rows: KeywordRow[];
  cards: RankingCard[];
  /** Keywords whose current data is incomplete, so they count only toward the total. */
  unavailable: number;
};

/** One category compared over two periods. `partial`: some of the chosen dates have no data. */
export const loadKeywordView = (slug: KeywordSlug, current: Dates, previous: Dates | null, partial = false): Promise<KeywordView> =>
  remember(["keywords", slug, current.start, current.end, previous && previous.start, previous && previous.end, partial], async ({ missingDates }) => {
    const [now, old] = await Promise.all([loadFigures(slug, current), previous && loadFigures(slug, previous)]);
    const gap = (dates: Dates) => missingDates.gsc.some((d) => d >= dates.start && d <= dates.end);
    const whole = { now: !partial && !gap(current), old: previous !== null && !gap(previous) };
    const paged = slug !== "targeted";
    const values = (f: KeywordFigures) => ({ clicks: f.clicks, impressions: f.impressions, ctr: ratio(f.clicks, f.impressions), position: f.position });
    const all = byImportance(
      now.keywords.map((name, i): KeywordFact & { row: KeywordRow } => {
        const [a, b] = [now.figures[i], old?.figures[i] ?? null];
        const was = b?.position ?? null;
        const gain = positionImprovement(a.position, was);
        const ranks: [Rank, Rank | null] = [rankOf(a.position, isComplete(a, whole.now)), b && rankOf(was, isComplete(b, whole.old))];
        return {
          name,
          now: values(a),
          old: b && values(b),
          movement: positionMovement(a.position, was),
          gain,
          ...(paged ? { mainPage: { now: a.page, old: b?.page ?? null } } : {}),
          row: { name, now: a.position, old: was, gain, ranks, ...(paged ? { pages: [a.page, b?.page ?? null], averages: [a.average, b?.average ?? null] } : {}) },
        };
      }),
    );
    const rows = all.map((k) => k.row);
    const counts: { now: Counts; old: Counts | null } = { now: countGroups(rows.map((r) => r.ranks[0])), old: old && countGroups(rows.map((r) => r.ranks[1]!)) };
    const pairs = rows.flatMap(({ ranks: [a, b] }) => (b ? [{ now: a, old: b }] : []));
    return {
      facts: all,
      rows,
      cards: GROUP_IDS.map((id) => ({ id, now: counts.now[id], old: counts.old?.[id] ?? null, tone: counts.old ? groupTone(id, pairs) : "neutral" })),
      unavailable: rows.filter((r) => r.ranks[0] === "unavailable").length,
    };
  });

/** Ranking group counts of every whole reporting window, oldest first. */
export async function loadRankingHistory(slug: KeywordSlug): Promise<{ window: Dates; counts: Counts | null }[]> {
  const { windows, counts } = await loadDerived<WindowsIndex>(windowsFile(slug));
  return windows.map((window, i) => ({ window, counts: counts[i] }));
}
