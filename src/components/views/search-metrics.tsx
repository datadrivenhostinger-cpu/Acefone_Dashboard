import { GscSeries, once, trend } from "@/lib/dashboard/calc";
import { searchInsights } from "@/lib/dashboard/insights";
import { loadClicks } from "@/lib/dashboard/data";
import { loadTable } from "@/lib/dashboard/store";
import { QuerySegmented } from "../toolbar";
import { TrendChart } from "../trend-chart";
import { Insights, KpiCards, SidePanel } from "../ui";
import { CLICKS_NOTE, CTR_NOTE, IMPRESSIONS_NOTE, one, POSITION_NOTE, type Query, type RangeContext, RangePage, SEARCH_METRICS, searchKpis, startGranularity } from "./shared";

export async function SearchMetrics({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const geography = one(query, "geo") === "india" ? "india" : "worldwide";
  return (
    <RangePage
      query={query}
      title="Search Metrics"
      source="gsc"
      geography={geography === "india" ? "India" : "Worldwide"}
      definitions={[CLICKS_NOTE, IMPRESSIONS_NOTE, CTR_NOTE, POSITION_NOTE]}
      controls={
        <QuerySegmented
          name="geo"
          label="Geography"
          value={geography}
          options={[
            { value: "worldwide", label: "Worldwide" },
            { value: "india", label: "India" },
          ]}
        />
      }
    >
      {(context) => <Content context={context} geography={geography} />}
    </RangePage>
  );
}

async function Content({ context, geography }: { context: RangeContext; geography: "india" | "worldwide" }) {
  const { current, previous, comparison } = context;
  const table = await loadTable("gsc_daily");
  const series = once(table, "segments", () => new GscSeries(table, (r) => [`${r.geography}|${r.segment}`]));
  const now = series.total(`${geography}|all`, current);
  const before = previous && series.total(`${geography}|all`, previous);
  // The client's own brand rule.
  const clicks = await loadClicks();
  const data = trend(current, (dates) => ({ ...series.total(`${geography}|all`, dates) }));
  const insights = searchInsights({
    current: now,
    previous: before,
    comparison,
    brand: { current: clicks.branded(geography, current), previous: previous && clicks.branded(geography, previous) },
    days: data.day,
  });
  return (
    <>
      <KpiCards lead items={searchKpis(now, before)} />
      <SidePanel>
        <TrendChart title="Search performance" key={startGranularity(current)} metrics={SEARCH_METRICS} data={data} initial={startGranularity(current)} />
        <Insights items={insights} />
      </SidePanel>
    </>
  );
}
