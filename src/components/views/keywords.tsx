import type { Bucket } from "@/lib/dashboard/calc";
import { type KeywordView, loadKeywordView, loadRankingHistory } from "@/lib/dashboard/data";
import { rankingInsights } from "@/lib/dashboard/insights";
import type { KeywordRow, RowsRequest } from "@/lib/dashboard/keyword-rows";
import { KEYWORD_PAGES, type KeywordPage } from "@/lib/dashboard/nav";
import { CATEGORY_DATES, daysIn, formatRange, TARGETED_DATES } from "@/lib/dashboard/ranges";
import { GROUPS, SEPARATE_GROUPS, TREND_GROUPS } from "@/lib/ranking";
import { AllKeywords, KeywordMoves } from "../keywords/keyword-lists";
import { KeywordTable } from "../keywords/keyword-table";
import { RankingGrid } from "../keywords/ranking-grid";
import { type Metric, TrendChart } from "../trend-chart";
import { Insights, Notice, Section, SidePanel, SplitBar } from "../ui";
import { MAIN_PAGE_NOTE, POSITION_NOTE, type Query, type RangeContext, RangePage } from "./shared";

type Note = [string, string];
const GROUP_NOTE: Note = ["Ranking groups", "Keywords are grouped by their rounded average position: Page 1 is 1 to 10, Page 2 & 3 is 11 to 30 and Page 4 to 10 is 31 to 100. These are reporting groups, not Google's own page numbers. Page 1 already includes the three position groups."];
const NOT_RANKING: Note = ["Not Ranking", "Either Google reported no appearance for the keyword in these dates, or its average position was after 100. If the source data has a gap, a keyword without a position is left out of every group except the total, because nothing can be confirmed."];
const WHOLE: Note = ["Whole-number positions", "Positions are averages, shown as whole numbers. Changes are worked out from the exact averages, so 4 → 4 can still be a small move. Hover over a position to see the exact figure."];
const ORDER: Note = ["Order of keywords", "Keywords for which Acefone appears most often in the selected dates come first. The same keywords are then compared with the earlier period."];
const ALL_PAGES: Note = ["Average across all pages", "The keyword's position counting every Acefone page that Google showed for it. Hover over a position to compare it with the main page."];
const PAGE_CHANGE: Note = ["Main page changed", "Google showed a different Acefone page most often than in the earlier period. The change then compares two pages, so it does not mean one page moved."];
const MISSING: Note = ["N/A", "Google reported no position for these dates. It does not mean zero."];

const TOP = 10;
const FIRST_MOVES = 6;
/** The chart always has about three months of reports to show a direction. */
const RECENT_REPORTS = 13;
/** Page groups are drawn together, so they use the most distinct colours. */
const COLOURS: Record<(typeof TREND_GROUPS)[number], string> = {
  position1: "#8b3fc7",
  position2to3: "#d6336c",
  position4to10: "#4d7c0f",
  page1: "#0036d9",
  page2to3: "#0891b2",
  page4to10: "#b8741a",
  notRanking: "#64748b",
};
const METRICS: Metric[] = TREND_GROUPS.map((id) => ({ key: id, label: GROUPS[id].label, format: "count", color: COLOURS[id] }));

export async function KeywordReport({ page, searchParams }: { page: KeywordPage; searchParams: Promise<Query> }) {
  const query = await searchParams;
  const targeted = page === "targeted";
  return (
    <RangePage
      query={query}
      title={KEYWORD_PAGES[page]}
      source="gsc"
      geography="India"
      dates={targeted ? TARGETED_DATES : CATEGORY_DATES}
      definitions={[targeted ? POSITION_NOTE : MAIN_PAGE_NOTE, GROUP_NOTE, NOT_RANKING, WHOLE, ORDER, ...(targeted ? [] : [ALL_PAGES, PAGE_CHANGE]), MISSING]}
      footer="Search Console leaves out very rare searches, so a keyword without an observed ranking is not proof that Acefone never appears for it."
    >
      {(context) => <Content context={context} page={page} />}
    </RangePage>
  );
}

const only = (view: KeywordView, movement: string): KeywordRow[] => view.facts.flatMap((k, i) => (k.movement === movement ? [view.rows[i]] : []));

async function Content({ context, page }: { context: RangeContext; page: KeywordPage }) {
  const { current, previous, comparison, selection, manifest } = context;
  const targeted = page === "targeted";
  const partial = selection.coverage !== "full";
  const [view, history] = await Promise.all([loadKeywordView(page, current, previous, partial), loadRankingHistory(page)]);
  const { rows, cards, facts, unavailable } = view;
  const [up, down, same, unknown] = ["improved", "declined", "unchanged", "unknown"].map((m) => only(view, m));
  const request: RowsRequest = { version: manifest.version, slug: page, current, previous, partial };

  // Only whole reports are drawn. A daily count would use another definition, so the two are never mixed.
  const finished = history.filter((h) => h.window.end <= current.end);
  const inside = finished.filter((h) => h.window.end >= current.start);
  const drawn = inside.length >= RECENT_REPORTS ? inside : finished.slice(-RECENT_REPORTS);
  const reports = {
    label: "Weekly",
    note: `${targeted ? "Each point is one full Thursday–Wednesday week" : "Each point is one full 30-day report ending on a Saturday"}, shown at its last day.${inside.length < drawn.length ? ` The ${drawn.length} latest reports up to the selected dates are drawn.` : ""}`,
    buckets: drawn.map(({ window, counts }): Bucket => ({ ...window, days: daysIn(window), whole: true, values: counts ?? {} })),
  };

  return (
    <>
      <RankingGrid cards={cards} request={request} period={formatRange(current)} comparison={previous ? comparison : null} />
      {unavailable > 0 && (
        <Notice tone="warn">
          {unavailable} {unavailable === 1 ? "keyword has" : "keywords have"} no position, but the source data is incomplete for these dates. {unavailable === 1 ? "It is" : "They are"} counted in Total Keywords only, not in Not Ranking.
        </Notice>
      )}
      <SidePanel>
        <TrendChart title="Ranking distribution" note="Number of keywords" startWithAll compare={SEPARATE_GROUPS} metrics={METRICS} initial="report" reports={reports} />
        <Insights items={rankingInsights(facts, rows, cards, comparison, !targeted)} />
      </SidePanel>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Section title={`Top ${Math.min(TOP, rows.length)} keywords`} note={comparison ? `compared with ${comparison}` : undefined} help={ORDER[1]}>
          <KeywordTable key={page} id="top-keywords" name="Top keywords" rows={rows.slice(0, TOP)} />
        </Section>
        <div className="min-w-0 space-y-4">
          <KeywordMoves key={JSON.stringify(request)} first={{ gain: up.slice(0, FIRST_MOVES), loss: down.slice(0, FIRST_MOVES) }} totals={{ gain: up.length, loss: down.length }} request={request} unavailable={previous ? null : selection.noPrevious} />
          <Section title="Keyword movement" note={comparison ? `since ${comparison}` : undefined} help="Compares each keyword's exact position with the earlier period. Changes under 0.05 count as no change. A keyword without a position in one of the periods cannot be compared.">
            {previous ? (
              <SplitBar
                parts={[
                  { label: "Improved", value: up.length, color: "var(--color-good)" },
                  { label: "No change", value: same.length, color: "#94a3b8" },
                  { label: "Slipped", value: down.length, color: "var(--color-bad)" },
                  { label: "Cannot compare", value: unknown.length, color: "#dbe3ee" },
                ]}
              />
            ) : (
              <p className="text-muted">{selection.noPrevious}</p>
            )}
          </Section>
        </div>
      </div>
      <AllKeywords key={page} count={rows.length} list={KEYWORD_PAGES[page]} request={request} note={`${targeted ? "Position is Acefone's average place" : "Position is the average place of the keyword's main page"} in Google results, so lower is better. N/A means Google reported no position, which is not the same as zero.`} />
    </>
  );
}
