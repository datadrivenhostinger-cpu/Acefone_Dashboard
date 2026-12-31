import type { ReactNode } from "react";
import { type Basis, Ga4Series, once, trend } from "@/lib/dashboard/calc";
import { changeInsight, moverInsights, movers, peakInsight } from "@/lib/dashboard/insights";
import type { Dates } from "@/lib/dashboard/ranges";
import { loadTable } from "@/lib/dashboard/store";
import { change, type Num, ratio } from "@/lib/metrics";
import type { Cell } from "@/lib/pipeline/datasets";
import { type Column, DataTable } from "../data-table";
import { GainLoss } from "../gain-loss";
import { TrendChart } from "../trend-chart";
import { Insights, type Kpi, KpiCards, Notice, Section, SidePanel } from "../ui";
import { NA_NOTE, type Query, type RangeContext, RangePage, SESSIONS_NOTE, startGranularity } from "./shared";

type Params = { searchParams: Promise<Query> };
export const GREY = "#94a3b8";
export const BASIS: [string, string] = [
  "How visits are totalled",
  "Whole weeks and months use the total GA4 reports for the period. Other date ranges add up daily visits, which can run slightly higher because a visit that crosses midnight counts on both days.",
];
export const AI_LIMIT: [string, string] = [
  "Identifiable AI visits",
  "Visits whose source is ChatGPT, Perplexity, Gemini, Claude or Copilot. AI visits that arrive without a source cannot be recognised, so real AI traffic is probably higher.",
];

/** Growth has its own card, so its small print names the two values. */
export const growth = (label: string, now: Num, old: Num): Kpi => ({
  label,
  value: change(now, old).percent,
  format: "pct_change",
  note: now === null || old === null ? "No comparison for these dates" : `${old.toLocaleString("en-US")} before, ${now.toLocaleString("en-US")} now`,
});

export const compareColumns = (label: string, unit: string, page?: Column["page"]): Column[] => [
  { label, format: "text", page },
  { label: "Now", format: "count", exportLabel: `${unit}, current period` },
  { label: "Before", format: "count", exportLabel: `${unit}, previous period` },
  { label: "Change", format: "change", toned: true },
  { label: "Change %", format: "pct_change", toned: true, exportLabel: "Change as a fraction of the previous period" },
];
export const compareRow = (name: string, now: Num, old: Num): Cell[] => {
  const d = change(now, old);
  return [name, now, old, d.absolute, d.percent];
};

export async function trafficSeries() {
  const [period, daily] = await Promise.all([loadTable("ga4_period"), loadTable("ga4_channel_daily")]);
  return once(period, "traffic", () => new Ga4Series(period, [{ segment: "traffic", table: daily, item: "segment", value: "sessions" }]));
}

/** Reads one GA4 segment for a page's dates, counting both periods the same way. */
export function reader(ga4: Ga4Series, current: Dates, previous: Dates | null) {
  const basis: Basis = ga4.basisFor(current, previous);
  return (segment: string, item: string): { now: number; old: number | null } => ({
    now: ga4.sessions(segment, item, current, basis),
    old: previous && ga4.sessions(segment, item, previous, basis),
  });
}
const plot = (ga4: Ga4Series, dates: Dates, segment: string, items: string[]) =>
  trend(dates, (part) => {
    const basis = ga4.basisFor(part, null);
    return Object.fromEntries(items.map((item) => [item, ga4.sessions(segment, item, part, basis)]));
  });

function UsersUnavailable({ children }: { children?: ReactNode }) {
  return (
    <Notice tone="warn" title="User counts are not available for these dates">
      GA4 counts each person once per period, so users cannot be added up from days or weeks. Exact counts exist for calendar months, Monday–Sunday weeks and Sunday–Saturday weeks. Choose one of those. {children}
    </Notice>
  );
}

export async function pageSeries() {
  const [period, daily] = await Promise.all([loadTable("ga4_period"), loadTable("ga4_page_daily")]);
  return once(period, "pages", () => new Ga4Series(period, [{ segment: "selected_page", table: daily, item: "page", value: "organic_sessions" }]));
}

export async function aiSeries() {
  const [period, ai, channels, pages] = await Promise.all([loadTable("ga4_period"), loadTable("ai_daily"), loadTable("ga4_channel_daily"), loadTable("chatgpt_page_daily")]);
  return once(
    period,
    "ai",
    () =>
      new Ga4Series(period, [
        { segment: "ai", table: ai, item: "platform", value: "sessions" },
        { segment: "traffic", table: channels, item: "segment", value: "sessions" },
        { segment: "chatgpt_landing_page", table: pages, item: "landing_page", value: "chatgpt_sessions" },
      ]),
  );
}

export async function ChatgptAnalysis({ searchParams }: Params) {
  return (
    <RangePage
      query={await searchParams}
      title="ChatGPT Analysis"
      source="ga4"
      geography="Worldwide"
      definitions={[
        ["ChatGPT visits", "GA4 sessions whose source is ChatGPT."],
        ["First-time ChatGPT users (legacy)", "GA4 total users whose first-ever visit came from ChatGPT, on www.acefone.com. Older client reports use this. It cannot be added across dates."],
        SESSIONS_NOTE,
        BASIS,
        NA_NOTE,
      ]}
      footer="Visits do not measure how often ChatGPT mentions Acefone."
    >
      {(context) => <Chatgpt context={context} />}
    </RangePage>
  );
}

async function Chatgpt({ context }: { context: RangeContext }) {
  const { current, previous, comparison, selection } = context;
  const ga4 = await aiSeries();
  const read = reader(ga4, current, previous);
  const [chatgpt, ai] = [read("ai", "ChatGPT"), read("ai", "all_platforms")];
  const data = plot(ga4, current, "ai", ["ChatGPT"]);
  const landing = ga4
    .items("chatgpt_landing_page")
    .map((name) => {
      const { now, old } = read("chatgpt_landing_page", name);
      return { name, now, before: old };
    })
    .filter((r) => r.now > 0 || (r.before ?? 0) > 0);
  const changed = movers(landing);
  const users = (dates: Dates | null) => dates && ga4.exactValue("chatgpt", "all_pages", "first_visit_chatgpt_users", dates);
  return (
    <>
      <KpiCards
        lead
        items={[
          { label: "ChatGPT visits", help: "GA4 sessions whose source is ChatGPT.", value: chatgpt.now, previous: chatgpt.old, format: "count" },
          growth("Growth", chatgpt.now, chatgpt.old),
          { label: "Share of AI traffic", help: "ChatGPT visits as a share of all identifiable AI visits.", value: ratio(chatgpt.now, ai.now), previous: ratio(chatgpt.old, ai.old), format: "percent", plain: true },
        ]}
      />
      <SidePanel>
        <TrendChart title="ChatGPT visits over time" key={startGranularity(current)} note="GA4 sessions" metrics={[{ key: "ChatGPT", label: "ChatGPT visits", format: "count" }]} data={data} initial={startGranularity(current)} />
        <Insights
          items={[
            ...changeInsight("ChatGPT visits", chatgpt.now, chatgpt.old, comparison),
            ...moverInsights({ gain: changed.gain.filter((r) => r.name !== "(not set)"), loss: changed.loss.filter((r) => r.name !== "(not set)") }, "visit"),
            ...peakInsight(data.day, "ChatGPT", "visit"),
          ]}
        />
      </SidePanel>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Top landing pages" note="Pages ChatGPT visitors arrive on">
          <DataTable
            id="landing"
            name="ChatGPT landing pages"
            columns={[
              { label: "Page", format: "text", page: "plain" },
              { label: "Visits", format: "count", exportLabel: "ChatGPT sessions" },
              { label: "Share", format: "percent", exportLabel: "Share of ChatGPT sessions" },
            ]}
            rows={landing.filter((r) => r.now > 0).map((r) => [r.name, r.now, ratio(r.now, chatgpt.now)])}
            sort={{ column: 1, descending: true }}
            pageSize={6}
            empty="No ChatGPT visits in this period."
          />
        </Section>
        <GainLoss
          noun="pages"
          measure="count"
          meaning={{ gain: "Pages with more visits from ChatGPT.", loss: "Pages with fewer visits from ChatGPT." }}
          gain={changed.gain}
          loss={changed.loss}
          unavailable={previous ? null : selection.noPrevious}
        />
      </div>
      <Section title="First-time ChatGPT users" note="Legacy metric, for matching older client reports" open={false}>
        {ga4.hasExact(current) ? (
          <div className="max-w-xs">
            <KpiCards items={[{ label: "First-time ChatGPT users", value: users(current), previous: users(previous), format: "count" }]} />
          </div>
        ) : (
          <UsersUnavailable />
        )}
        <p className="mt-3 text-[13px] text-muted">This counts people whose first-ever visit came from ChatGPT. The figures above count every visit, so the two are not comparable.</p>
      </Section>
    </>
  );
}
