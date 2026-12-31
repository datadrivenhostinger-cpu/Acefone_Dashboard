import { type ReactNode, Suspense } from "react";
import { GEOGRAPHIES, type Geography, GEOGRAPHY_KEYS, isGeography, type SectionKey, SECTION_KEYS, SECTIONS } from "@/lib/client-metrics";
import { trend } from "@/lib/dashboard/calc";
import { type ExactPeople, loadExactPeople, loadPeople, type People, type Totals } from "@/lib/dashboard/data";
import { pageName } from "@/lib/dashboard/format";
import { changeInsight, moverInsights, movers, peakInsight } from "@/lib/dashboard/insights";
import { AI_CARDS, SECTION_TRAFFIC } from "@/lib/dashboard/labels";
import type { Dates } from "@/lib/dashboard/ranges";
import { loadLists } from "@/lib/dashboard/store";
import { type Num, ratio } from "@/lib/metrics";
import { DataTable } from "../data-table";
import { GainLoss } from "../gain-loss";
import { QuerySegmented, QuerySelect, Tabs } from "../toolbar";
import { type Metric, TrendChart } from "../trend-chart";
import { Insights, KpiCards, Notice, Section, SidePanel, SkeletonLines } from "../ui";
import { formatStamp } from "../frame";
import { BASIS, compareColumns, compareRow, growth, pageSeries } from "./ga4";
import { one, type Query, type RangeContext, RangePage, SESSIONS_NOTE, startGranularity } from "./shared";

type Params = { searchParams: Promise<Query> };

const COUNTED: [string, string] = [
  "How traffic is counted",
  "People, not visits (GA4 total users). GA4 counts each person once in a period, however often they return, and files them under the way they first found the website.",
];
const NOT_ADDED: [string, string] = [
  "Why traffic cannot be added up",
  "Someone who comes on two days, from two countries or to two parts of the website is still one person. So days, countries and sections can add up to more than the total.",
];
const OTHERS: [string, string] = ["Others", "Every country except India, the United States and the United Kingdom, plus people whose country is unknown."];

const geographyOf = (query: Query, fallback: Geography): Geography => {
  const asked = one(query, "geo");
  return isGeography(asked) ? asked : fallback;
};
const GeographyControl = ({ value }: { value: Geography }) => (
  <QuerySelect name="geo" label="Country" value={value} options={GEOGRAPHY_KEYS.map((key) => ({ value: key, label: GEOGRAPHIES[key] }))} />
);
const names = (geography: Geography) => (geography === "worldwide" ? "worldwide" : geography === "others" ? "in other countries" : `in ${geography === "india" ? "India" : `the ${GEOGRAPHIES[geography]}`}`);

/** Reads one definition for a page's dates. A comparison appears only when both periods were counted exactly. */
function counter(people: People, definition: string, { current, previous }: { current: Dates; previous: Dates | null }) {
  return (geography: string, item: string) => ({ now: people.value(definition, geography, item, current), old: people.value(definition, geography, item, previous) });
}
const plotPeople = (people: People, dates: Dates, series: Record<string, [definition: string, geography: string, item: string]>) =>
  trend(dates, (part) => Object.fromEntries(Object.entries(series).map(([key, [definition, geography, item]]) => [key, people.value(definition, geography, item, part)])));

type Shown = Totals & { loading: boolean };

/**
 * Draws whatever depends on exact totals. When a period has to be fetched, placeholders of the same size
 * show first and only this part waits. The key ties each wait to its own selection, so an answer for dates
 * the reader has left can never replace the current ones.
 */
function WithTotals({ exact, id, children }: { exact: ExactPeople; id: string; children: (shown: Shown) => ReactNode }) {
  const { later, ...ready } = exact;
  if (!later) return children({ ...ready, loading: false });
  return (
    <Suspense key={id} fallback={children({ ...ready, loading: true })}>
      <Arrived later={later}>{children}</Arrived>
    </Suspense>
  );
}
const Arrived = async ({ later, children }: { later: Promise<Totals>; children: (shown: Shown) => ReactNode }) => <div className="fade grid grid-cols-1 gap-4">{children({ ...(await later), loading: false })}</div>;
const waitId = (name: string, geography: string, { current, previous }: RangeContext) => [name, geography, current.start, current.end, previous?.start].join("|");

const PROBLEMS = {
  signin: "The dashboard's connection to Google Analytics needs to be renewed. Please tell the person who looks after this dashboard.",
  quota: "Google Analytics has reached its request limit for now. Try again later.",
  network: "Google Analytics could not be reached. Try again in a moment.",
  rejected: "Google Analytics returned figures that did not pass our checks, so they are not shown.",
};

/** Appears only when Google could not give a total. */
function RetrievalNotice({ shown: { problem, olderThan }, missing, context }: { shown: Shown; missing: boolean; context: RangeContext }) {
  if (problem) {
    return (
      <Notice tone="warn" title={missing ? "Total traffic could not be loaded for these dates" : `Traffic for the earlier period (${context.comparison}) could not be loaded`}>
        {PROBLEMS[problem]} The daily figures in the chart are not affected.
      </Notice>
    );
  }
  return olderThan ? <Notice>Google Analytics could not be reached, so the latest confirmed totals are shown, from {formatStamp(olderThan)}.</Notice> : null;
}

const OVERVIEW = "overview";

export async function OrganicTraffic({ searchParams }: Params) {
  const query = await searchParams;
  const geography = geographyOf(query, "india");
  const asked = one(query, "section") ?? "";
  const section = Object.hasOwn(SECTIONS, asked) ? (asked as SectionKey) : null;
  return (
    <RangePage
      query={query}
      title="Organic Traffic"
      source="ga4"
      geography={GEOGRAPHIES[geography]}
      definitions={[
        ["Organic Traffic", "People who first found the website through unpaid search results."],
        COUNTED,
        ["Website sections", "Organic Traffic that opened at least one page in that part of the website, whichever page they arrived on."],
        NOT_ADDED,
        OTHERS,
      ]}
      controls={<GeographyControl value={geography} />}
    >
      {(context) => (
        <>
          <Tabs name="section" value={section ?? OVERVIEW} options={[{ value: OVERVIEW, label: "Overview" }, ...SECTION_KEYS.map((key) => ({ value: key, label: SECTIONS[key] }))]} />
          <Organic key={section} context={context} geography={geography} section={section} />
        </>
      )}
    </RangePage>
  );
}

async function Organic({ context, geography, section }: { context: RangeContext; geography: Geography; section: SectionKey | null }) {
  const { current } = context;
  const [people, exact] = await Promise.all([
    loadPeople("acquisition_users", "organic_section_users"),
    loadExactPeople(
      [
        { definition: "acquisition_users", geographies: [geography] },
        { definition: "organic_section_users", geographies: [geography] },
      ],
      context,
    ),
  ]);
  const read = (shown: Shown) => {
    const organic = counter(shown.people, "acquisition_users", context)(geography, "organic_search");
    return { organic, viewed: counter(shown.people, "organic_section_users", context), compared: organic.old === null ? null : context.comparison };
  };
  const id = waitId("organic", geography, context);

  if (section) {
    const label = SECTION_TRAFFIC[section];
    const data = plotPeople(people, current, { [section]: ["organic_section_users", geography, section], organic: ["acquisition_users", geography, "organic_search"] });
    return (
      <>
        <WithTotals exact={exact} id={id}>
          {(shown) => {
            const { organic, viewed } = read(shown);
            const own = viewed(geography, section);
            const share = { now: ratio(own.now, organic.now), old: ratio(own.old, organic.old) };
            return (
              <>
                <RetrievalNotice shown={shown} missing={own.now === null || organic.now === null} context={context} />
                <KpiCards
                  lead
                  loading={shown.loading}
                  className="lg:grid-cols-3"
                  items={[
                    { label, help: `People ${names(geography)} from unpaid search who opened ${section === "home" ? "the home page" : `at least one ${SECTIONS[section].toLowerCase()} page`}.`, value: own.now, previous: own.old, format: "count" },
                    growth("Growth", own.now, own.old),
                    { label: "Share of Organic Traffic", help: `How much of all Organic Traffic opened ${section === "home" ? "the home page" : "this section"}.`, value: share.now, previous: share.old, format: "percent", plain: true },
                  ]}
                />
              </>
            );
          }}
        </WithTotals>
        <SidePanel>
          <TrendChart
            key={startGranularity(current)}
            title={`${label} over time`}
            metrics={[
              { key: section, label, format: "count" },
              { key: "organic", label: "All Organic Traffic", format: "count" },
            ]}
            data={data}
            initial={startGranularity(current)}
          />
          <WithTotals exact={exact} id={id}>
            {(shown) => {
              const { organic, viewed, compared } = read(shown);
              const own = viewed(geography, section);
              return <Insights loading={shown.loading} items={[...changeInsight(label, own.now, own.old, compared), ...changeInsight("All Organic Traffic", organic.now, organic.old, compared), ...peakInsight(data.day, section, "person")]} />;
            }}
          </WithTotals>
        </SidePanel>
      </>
    );
  }

  const data = plotPeople(people, current, {
    organic: ["acquisition_users", geography, "organic_search"],
    ...Object.fromEntries(SECTION_KEYS.map((key): [string, [string, string, string]] => [key, ["organic_section_users", geography, key]])),
  });
  return (
    <>
      <WithTotals exact={exact} id={id}>
        {(shown) => {
          const { organic, viewed } = read(shown);
          const blog = viewed(geography, "blog");
          return (
            <>
              <RetrievalNotice shown={shown} missing={organic.now === null || blog.now === null} context={context} />
              <KpiCards
                lead
                loading={shown.loading}
                className="lg:grid-cols-3"
                items={[
                  { label: "Organic Traffic", help: `People ${names(geography)} who first found the website through unpaid search results.`, value: organic.now, previous: organic.old, format: "count" },
                  growth("Growth", organic.now, organic.old),
                  { label: SECTION_TRAFFIC.blog, help: "People from unpaid search who opened at least one blog page. Already included in Organic Traffic.", value: blog.now, previous: blog.old, format: "count" },
                ]}
              />
            </>
          );
        }}
      </WithTotals>
      <SidePanel>
        <TrendChart
          key={startGranularity(current)}
          title="Organic Traffic over time"
          metrics={[{ key: "organic", label: "All organic", format: "count" }, ...SECTION_KEYS.map((key): Metric => ({ key, label: SECTIONS[key], format: "count" }))]}
          data={data}
          initial={startGranularity(current)}
        />
        <WithTotals exact={exact} id={id}>
          {(shown) => {
            const { organic, viewed, compared } = read(shown);
            const biggest = movers(SECTION_KEYS.map((key) => ({ key, ...viewed(geography, key) })).map((s) => ({ name: SECTIONS[s.key], now: s.now, before: s.old })));
            return <Insights loading={shown.loading} items={[...changeInsight("Organic Traffic", organic.now, organic.old, compared), ...moverInsights(biggest, "person", false), ...peakInsight(data.day, "organic", "person")]} />;
          }}
        </WithTotals>
      </SidePanel>
    </>
  );
}

export async function DirectTraffic({ searchParams }: Params) {
  const query = await searchParams;
  const geography = geographyOf(query, "india");
  return (
    <RangePage
      query={query}
      title="Direct Traffic"
      source="ga4"
      geography={GEOGRAPHIES[geography]}
      definitions={[["Direct Traffic", "People who first came straight to the website, for example by typing its address, or whose first source GA4 could not tell. Nothing is filtered or adjusted."], COUNTED, NOT_ADDED, OTHERS]}
      controls={<GeographyControl value={geography} />}
    >
      {(context) => <Direct context={context} geography={geography} />}
    </RangePage>
  );
}

async function Direct({ context, geography }: { context: RangeContext; geography: Geography }) {
  const { current } = context;
  // Every country fits in the same request, so changing the country later needs no other one.
  const [people, exact] = await Promise.all([loadPeople("acquisition_users"), loadExactPeople([{ definition: "acquisition_users", geographies: GEOGRAPHY_KEYS }], context)]);
  const read = (shown: Shown) => {
    const acquired = counter(shown.people, "acquisition_users", context);
    return { direct: acquired(geography, "direct"), organic: acquired(geography, "organic_search"), world: acquired("worldwide", "direct") };
  };
  const id = waitId("direct", geography, context);
  const data = plotPeople(people, current, { direct: ["acquisition_users", geography, "direct"], organic: ["acquisition_users", geography, "organic_search"] });
  return (
    <>
      <WithTotals exact={exact} id={id}>
        {(shown) => {
          const { direct, organic, world } = read(shown);
          return (
            <>
              <RetrievalNotice shown={shown} missing={direct.now === null} context={context} />
              <KpiCards
                lead
                loading={shown.loading}
                className="lg:grid-cols-3"
                items={[
                  { label: "Direct Traffic", help: `People ${names(geography)} who first came straight to the website, or whose first source is unknown.`, value: direct.now, previous: direct.old, format: "count" },
                  growth("Growth", direct.now, direct.old),
                  geography === "worldwide"
                    ? { label: "Organic Traffic", help: "People who first came from unpaid search, for comparison.", value: organic.now, previous: organic.old, format: "count" }
                    : { label: "Direct Traffic Worldwide", help: "All countries together.", value: world.now, previous: world.old, format: "count" },
                ]}
              />
            </>
          );
        }}
      </WithTotals>
      <SidePanel>
        <TrendChart
          key={startGranularity(current)}
          title="Direct Traffic over time"
          metrics={[
            { key: "direct", label: "Direct Traffic", format: "count" },
            { key: "organic", label: "Organic Traffic", format: "count" },
          ]}
          data={data}
          initial={startGranularity(current)}
        />
        <WithTotals exact={exact} id={id}>
          {(shown) => {
            const { direct, organic, world } = read(shown);
            const compared = direct.old === null ? null : context.comparison;
            return (
              <Insights
                loading={shown.loading}
                items={[
                  ...changeInsight("Direct Traffic", direct.now, direct.old, compared),
                  ...changeInsight("Organic Traffic", organic.now, organic.old, compared),
                  ...(geography === "worldwide" ? [] : changeInsight("Direct Traffic Worldwide", world.now, world.old, compared)),
                  ...peakInsight(data.day, "direct", "person"),
                ]}
              />
            );
          }}
        </WithTotals>
      </SidePanel>
    </>
  );
}

export async function AiTraffic({ searchParams }: Params) {
  const query = await searchParams;
  const geography = geographyOf(query, "worldwide");
  return (
    <RangePage
      query={query}
      title="AI Search Traffic"
      source="ga4"
      geography={GEOGRAPHIES[geography]}
      compares={false}
      definitions={[
        ["AI Search Traffic", "People who first found the website through ChatGPT, Perplexity, Claude or Gemini."],
        COUNTED,
        ["What cannot be seen", "People who arrive from an AI platform without a source cannot be recognised, so real AI traffic is probably higher."],
        NOT_ADDED,
        OTHERS,
      ]}
      controls={<GeographyControl value={geography} />}
      footer="This measures people who came from AI platforms. It does not measure how often they mention Acefone."
    >
      {(context) => <Ai context={context} geography={geography} />}
    </RangePage>
  );
}

/** Copilot is still collected and classified, but the client follows only these four. */
async function Ai({ context, geography }: { context: RangeContext; geography: Geography }) {
  const { current } = context;
  const [people, exact] = await Promise.all([loadPeople("ai_users"), loadExactPeople([{ definition: "ai_users", geographies: GEOGRAPHY_KEYS }], context)]);
  const data = plotPeople(people, current, Object.fromEntries(AI_CARDS.map((p): [string, [string, string, string]] => [p, ["ai_users", geography, p]])));
  return (
    <>
      <WithTotals exact={exact} id={waitId("ai", geography, context)}>
        {(shown) => {
          const items = AI_CARDS.map((p) => ({ label: p, help: `People ${names(geography)} who first found the website through ${p}.`, value: shown.people.value("ai_users", geography, p, current), format: "count" as const, valueOnly: true }));
          return (
            <>
              <RetrievalNotice shown={shown} missing={items.some((i) => i.value === null)} context={context} />
              <KpiCards loading={shown.loading} className="lg:grid-cols-4" items={items} />
            </>
          );
        }}
      </WithTotals>
      <TrendChart key={startGranularity(current)} title="Traffic by AI platform" startWithAll metrics={AI_CARDS.map((p) => ({ key: p, label: p, format: "count" }))} data={data} initial={startGranularity(current)} />
    </>
  );
}

export async function SelectedPages({ searchParams }: Params) {
  const query = await searchParams;
  const visits = one(query, "metric") === "visits";
  return (
    <RangePage
      query={query}
      title="Selected Pages"
      source="ga4"
      geography="Worldwide"
      definitions={[
        ["Organic Traffic", "People who first found the website through unpaid search and began an unpaid search visit on this page."],
        COUNTED,
        ["Organic visits", "GA4 sessions from unpaid search that landed on the page, on www.acefone.com."],
        NOT_ADDED,
        SESSIONS_NOTE,
        BASIS,
      ]}
      controls={
        <QuerySegmented
          name="metric"
          label="Metric"
          value={visits ? "visits" : "visitors"}
          options={[
            { value: "visitors", label: "Traffic" },
            { value: "visits", label: "Visits" },
          ]}
        />
      }
      footer="The 26 pages come from the client's reference report."
    >
      {(context) => <Pages context={context} visits={visits} />}
    </RangePage>
  );
}

async function Pages({ context, visits }: { context: RangeContext; visits: boolean }) {
  // Visits are counted by session, so they can be added across days and never need a request.
  const [people, exact, sessions, { pages }] = await Promise.all([
    loadPeople("selected_page_users"),
    visits ? null : loadExactPeople([{ definition: "selected_page_users", geographies: ["worldwide"] }], context),
    pageSeries(),
    loadLists(),
  ]);
  const props = { context, visits, sessions, pages, daily: people };
  if (!exact) return <PagesReport {...props} shown={{ people, problem: null, olderThan: null, loading: false }} />;
  return (
    <WithTotals exact={exact} id={waitId("pages", "worldwide", context)}>
      {(shown) => <PagesReport {...props} shown={shown} />}
    </WithTotals>
  );
}

type PagesProps = { context: RangeContext; visits: boolean; shown: Shown; daily: People; sessions: Awaited<ReturnType<typeof pageSeries>>; pages: string[] };

function PagesReport({ context, visits, shown, daily, sessions, pages }: PagesProps) {
  const { current, previous, comparison, selection } = context;
  const { people, loading } = shown;
  const basis = sessions.basisFor(current, previous);
  const count = (page: string, dates: Dates | null, exact = basis, from = people): Num =>
    !dates ? null : visits ? sessions.sessions("selected_page", page, dates, exact, "organic_sessions") : from.value("selected_page_users", "worldwide", page, dates);
  const rows = pages.map((name) => ({ name, now: count(name, current), before: count(name, previous) }));
  const available = rows.every((r) => r.now !== null);
  const comparable = rows.every((r) => r.before !== null);
  const compared = available && comparable;
  const { gain, loss } = movers(rows);
  const noun = visits ? "visit" : "person";
  const measure = visits ? "organic visits" : "Organic Traffic";
  const unit = visits ? "Organic visits (sessions)" : "Organic Traffic";

  // The four or five busiest pages. When a total is missing for these dates, the days still give an order.
  const size = (page: string) => count(page, current) ?? sessions.sessions("selected_page", page, current, "daily_sum", "organic_sessions");
  const top = [...pages].sort((a, b) => size(b) - size(a) || (a < b ? -1 : 1)).slice(0, visits ? 4 : 5);
  const data = trend(current, (part) => {
    const own = sessions.basisFor(part, null);
    // A visit has one landing page, so visits can be added across pages. People cannot.
    const total: Record<string, Num> = visits ? { total: pages.reduce((a, p) => a + count(p, part, own)!, 0) } : {};
    // The chart keeps to the stored days, weeks and months.
    return { ...total, ...Object.fromEntries(top.map((p) => [p, count(p, part, own, daily)])) };
  });
  const sum = (key: "now" | "before") => (visits && rows.every((r) => r[key] !== null) ? rows.reduce((a, r) => a + r[key]!, 0) : null);
  const [now, old] = [sum("now"), sum("before")];
  const busiest = rows.find((r) => r.name === top[0])!;
  const moving = { format: "count" as const, suffix: `of ${pages.length}`, note: compared ? `Compared with ${comparison}` : "No comparison for these dates" };
  return (
    <>
      <RetrievalNotice shown={shown} missing={!available} context={context} />
      <KpiCards
        lead
        loading={loading}
        items={[
          ...(visits
            ? [
                { label: "Organic visits", help: "GA4 sessions from unpaid search that landed on one of the 26 selected pages.", value: now, previous: old, format: "count" as const },
                growth("Traffic growth", now, old),
              ]
            : [{ label: `Busiest: ${pageName(busiest.name)}`, help: "Organic Traffic (people) that landed on the busiest of the 26 pages. No total is shown for all pages, because one person can land on several.", value: busiest.now, previous: busiest.before, format: "count" as const, suffix: "people" }]),
          { label: "Pages gaining", value: compared ? gain.length : null, ...moving },
          { label: "Pages losing", value: compared ? loss.length : null, ...moving },
        ]}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <TrendChart
          key={`${noun}${startGranularity(current)}`}
          title={`${visits ? "Organic visits" : "Organic Traffic"} over time`}
          note={visits ? undefined : "Five busiest pages"}
          metrics={[...(visits ? [{ key: "total", label: `All ${pages.length} pages`, format: "count" as const }] : []), ...top.map((p): Metric => ({ key: p, label: pageName(p), format: "count" }))]}
          data={data}
          initial={startGranularity(current)}
        />
        {loading && !compared ? (
          <Section title="Page gain">
            <SkeletonLines rows={8} />
          </Section>
        ) : (
          <GainLoss
            key={noun}
            noun="pages"
            measure="count"
            meaning={{ gain: `Pages with more ${measure}.`, loss: `Pages with ${visits ? "fewer" : "less"} ${measure}.` }}
            gain={gain}
            loss={loss}
            unavailable={compared ? null : (selection.noPrevious ?? "There is no traffic total to compare for these dates.")}
          />
        )}
      </div>
      <Insights wide loading={loading} items={[...changeInsight("Organic visits to these pages", now, old, comparison), ...moverInsights({ gain, loss }, noun), ...(compared ? [{ title: `${gain.length} pages gained and ${loss.length} lost`, detail: `${pages.length - gain.length - loss.length} did not change since ${comparison}.`, tone: "neutral" as const }] : [])]} />
      {loading && !available && (
        <Section title={`All ${pages.length} pages`} note={unit}>
          <SkeletonLines rows={8} />
        </Section>
      )}
      {available && (
        <Section title={`All ${pages.length} pages`} note={unit}>
          <DataTable
            key={noun}
            id="pages"
            name="Selected pages"
            search="Search pages"
            columns={compareColumns("Page", unit, "link")}
            rows={rows.map((r) => compareRow(r.name, r.now, r.before))}
            sort={{ column: 1, descending: true }}
            pageSize={8}
            note={`A 0 here is a confirmed zero. ${visits ? "" : "One person can land on several pages, so the rows should not be added up. "}Change % is N/A when the earlier value is zero.`}
            about={[["Metric", unit]]}
          />
        </Section>
      )}
    </>
  );
}
