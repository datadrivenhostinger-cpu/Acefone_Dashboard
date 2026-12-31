import type { Format } from "@/lib/dashboard/format";
import { formatDate, formatMonth, formatRange } from "@/lib/dashboard/ranges";
import { getManifest, loadReport } from "@/lib/dashboard/store";
import { type Num, ratio } from "@/lib/metrics";
import type { Cell } from "@/lib/pipeline/datasets";
import type { SnapshotTable } from "@/lib/pipeline/snapshot";
import { type Column, DataTable } from "../data-table";
import { Frame } from "../frame";
import { QuerySelect } from "../toolbar";
import { type Kpi, KpiCards, Notice, Section, Unavailable } from "../ui";
import { records } from "@/lib/dashboard/calc";
import { CTR_NOTE, NA_NOTE, one, POSITION_NOTE, type Query } from "./shared";

type Row = Record<string, Cell>;
const num = (value: Cell | undefined): Num => (typeof value === "number" ? value : null);
const titled = (text: string) => ({ all: "All searches", branded: "Branded", non_branded: "Non-branded", undisclosed: "Undisclosed" })[text] ?? text;

export async function PeriodReport({ kind, searchParams }: { kind: "weekly" | "monthly"; searchParams: Promise<Query> }) {
  const query = await searchParams;
  const manifest = await getManifest();
  const legacy = kind === "weekly" && one(query, "weeks") === "sun-sat";
  const type = kind === "monthly" ? "month" : legacy ? "week_sun_sat" : "week";
  const periods = manifest?.reports[type] ?? [];
  const asked = one(query, "start");
  const chosen = asked ? periods.find((p) => p.start === asked) : periods.findLast((p) => p.status === "complete");
  const index = chosen ? periods.indexOf(chosen) : -1;
  const before = index > 0 ? periods[index - 1] : null;
  const convention = legacy ? "Sunday–Saturday (older client reports)" : "Monday–Sunday (standard)";
  const name = (p: { start: string; end: string }) => (kind === "monthly" ? formatMonth(p.start) : formatRange(p));
  const report = chosen && (await loadReport(type, chosen.start));
  return (
    <Frame
      key={`${type}${chosen?.start}`}
      title={kind === "weekly" ? "Weekly Report" : "Monthly Report"}
      source="both"
      geography="Search and keywords as labelled; GA4 worldwide"
      manifest={manifest}
      period={chosen ? formatRange(chosen) : "No valid period selected"}
      comparison={chosen?.status === "complete" && before ? formatRange(before) : null}
      definitions={[
        ...(kind === "weekly" ? ([["Week convention", convention]] as [string, string][]) : []),
        CTR_NOTE,
        POSITION_NOTE,
        ["GA4 totals", "GA4's own totals for the whole period. Users are never added up from shorter periods."],
        NA_NOTE,
      ]}
      controls={
        manifest && (
          <>
            {kind === "weekly" && (
              <QuerySelect
                name="weeks"
                label="Week"
                value={legacy ? "sun-sat" : "mon-sun"}
                clears={["start"]}
                options={[
                  { value: "mon-sun", label: "Monday–Sunday" },
                  { value: "sun-sat", label: "Sunday–Saturday (legacy)" },
                ]}
              />
            )}
            <QuerySelect
              name="start"
              label={kind === "weekly" ? "Dates" : "Month"}
              icon="calendar"
              value={chosen?.start ?? ""}
              options={[
                ...(chosen ? [] : [{ value: "", label: "Choose a period" }]),
                ...[...periods].reverse().map((p) => ({ value: p.start, label: `${name(p)}${p.status === "partial" ? " (partial)" : ""}` })),
              ]}
            />
          </>
        )
      }
      footer="Google Search Console days run on Pacific time and Google Analytics days on India time, so the two never line up exactly."
    >
      {!report || !chosen ? (
        <Unavailable title="No report for that period">Choose a period from the list above.</Unavailable>
      ) : (
        <Body report={report} partial={chosen.status === "partial"} comparison={before && chosen.status === "complete" ? name(before) : null} />
      )}
    </Frame>
  );
}

function PartialNotice({ tables }: { tables: SnapshotTable[] }) {
  const ends = (source: string) => records(tables[0]).find((r) => r.source === source)?.data_through;
  const [gsc, ga4] = [ends("gsc"), ends("ga4")];
  return (
    <Notice tone="warn" title="Partial period">
      Search Console data runs through {gsc ? formatDate(String(gsc)) : "no date in this period"}
      {ga4 ? ` and GA4 data through ${formatDate(String(ga4))}` : ", and GA4 has no processed days in it yet"}. Changes are not shown, because a partial period cannot be compared with a full one. For a like-for-like comparison, use This month on any report page.
    </Notice>
  );
}

function Body({ report, partial, comparison }: { report: Record<"summary" | "keywords" | "pages" | "ai_chatgpt", SnapshotTable>; partial: boolean; comparison: string | null }) {
  const summary = records(report.summary);
  const find = (source: string, geography: string, segment: string, metric: string) =>
    summary.find((r) => r.source === source && r.geography === geography && r.segment === segment && r.metric === metric);
  const kpi = (label: string, icon: Kpi["icon"], format: Format, row: Row | undefined, plain = false): Kpi => ({
    label,
    icon,
    format,
    plain,
    value: num(row?.current),
    // A partial period is never set against a full one.
    previous: partial ? null : num(row?.previous),
  });
  const ga4 = (segment: string, metric = "sessions") => find("ga4", "worldwide", segment, metric);
  const note = comparison ? `compared with ${comparison}` : "no comparison";
  const gsc = (geography: string, segment: string, metric: string) => find("gsc", geography, segment, metric);

  const searchRow = (name: string, geography: string, segment: string): Cell[] => {
    const get = (metric: string) => gsc(geography, segment, metric);
    return [
      name,
      geography === "india" ? "India" : "Worldwide",
      num(get("clicks")?.current),
      num(get("clicks")?.change),
      num(get("clicks")?.change_pct),
      num(get("impressions")?.current),
      num(get("ctr")?.current),
      num(get("average_position")?.current),
      num(get("average_position")?.position_improvement),
    ];
  };
  const searchColumns = (first: string): Column[] => [
    { label: first, format: "text" },
    { label: "Geography", format: "text" },
    { label: "Clicks", format: "count" },
    { label: "Clicks Change", format: "change", toned: true },
    { label: "Clicks Change %", format: "pct_change", toned: true },
    { label: "Impressions", format: "count" },
    { label: "CTR", format: "percent" },
    { label: "Avg Position", format: "position", exportLabel: "GSC average position" },
    { label: "Position Change", format: "position_change", toned: true, exportLabel: "Position change (positive is better)" },
  ];
  const keywords = records(report.keywords);
  const lists = [...new Set(keywords.flatMap((k) => String(k.lists).split("; ")))].filter((l) => l !== "Targeted Keywords");
  const targeted = keywords.filter((k) => String(k.lists).split("; ").includes("Targeted Keywords"));
  const pages = records(report.pages);
  const pageValue = (page: Cell, metric: string) => pages.find((r) => r.page === page && r.metric === metric);
  const ai = records(report.ai_chatgpt);
  const platforms = ai.filter((r) => r.segment === "ai" && r.metric === "sessions");
  const users = ai.find((r) => r.metric === "first_visit_chatgpt_users");
  const landing = ai.filter((r) => r.segment === "chatgpt_landing_page");
  const changeColumns: Column[] = [
    { label: "Current", format: "count" },
    { label: "Previous", format: "count" },
    { label: "Change", format: "change", toned: true },
    { label: "Change %", format: "pct_change", toned: true },
  ];
  const changes = (r: Row): Cell[] => [num(r.current), partial ? null : num(r.previous), num(r.change), num(r.change_pct)];
  const organic = ga4("organic_search");
  const total = ga4("total");

  return (
    <>
      {partial && <PartialNotice tables={[report.summary]} />}
      <Section title="Search Performance" note={`Worldwide, ${note}`}>
        <KpiCards
          items={[
            kpi("Clicks", "click", "count", gsc("worldwide", "all", "clicks")),
            kpi("Impressions", "eye", "count", gsc("worldwide", "all", "impressions")),
            kpi("CTR", "percent", "percent", gsc("worldwide", "all", "ctr")),
            kpi("Average Position", "target", "position", gsc("worldwide", "all", "average_position")),
          ]}
        />
        <div className="mt-4">
          <DataTable
            id="search"
            name="Search performance"
            columns={searchColumns("Segment")}
            rows={["worldwide", "india"].flatMap((g) => ["all", "branded", "non_branded", "undisclosed"].map((s) => searchRow(titled(s), g, s)))}
            note="Undisclosed covers queries Google withholds, which have no position."
          />
        </div>
      </Section>
      <Section title="Website Traffic" note={`GA4 sessions, ${note}`}>
        {total ? (
          <>
            <KpiCards
              items={[
                kpi("Total Sessions", "users", "count", total),
                kpi("Organic Search", "search", "count", organic),
                kpi("Organic Blog", "file", "count", ga4("organic_blog")),
                kpi("Direct", "chart", "count", ga4("direct")),
              ]}
            />
            <div className="mt-4">
              <DataTable
                id="traffic"
                name="Website traffic"
                columns={[{ label: "Channel", format: "text" }, ...changeColumns, { label: "Share of Sessions", format: "percent" }]}
                rows={[
                  ["Total", total],
                  ["Organic Search", organic!],
                  ["Organic Blog (part of Organic Search)", ga4("organic_blog")!],
                  ["Direct", ga4("direct")!],
                  ["Identifiable AI", ga4("identifiable_ai")!],
                ].map(([label, row]) => [label as string, ...changes(row as Row), ratio(num((row as Row).current), num(total.current))])}
              />
            </div>
          </>
        ) : (
          <p className="text-muted">GA4 has no processed data in this period yet.</p>
        )}
      </Section>
      <Section title="Keyword Categories" note="India">
        <DataTable
          id="categories"
          name="Keyword categories"
          columns={searchColumns("Category")}
          rows={["Targeted Keywords", ...lists].map((l) => searchRow(l, "india", `keyword_list: ${l}`))}
          note="Targeted keywords also belong to a category, so these rows overlap and should not be added together."
        />
      </Section>
      <Section title="Targeted Keywords" note="India">
        <DataTable
          id="targeted"
          name="Targeted keywords"
          pageSize={25}
          columns={[
            { label: "Keyword", format: "text" },
            { label: "Category", format: "text" },
            { label: "Clicks", format: "count" },
            { label: "Impressions", format: "count" },
            { label: "CTR", format: "percent" },
            { label: "Current Position", format: "position", exportLabel: "Current GSC average position" },
            { label: "Previous Position", format: "position", exportLabel: "Previous GSC average position" },
            { label: "Position Change", format: "position_change", toned: true, exportLabel: "Position change (positive is better)" },
          ]}
          rows={targeted.map((k) => [
            k.keyword,
            String(k.lists).split("; ").filter((l) => l !== "Targeted Keywords").join(", "),
            k.clicks,
            k.impressions,
            k.ctr,
            k.position,
            partial ? null : k.previous_position,
            k.position_improvement,
          ])}
          sort={{ column: 3, descending: true }}
        />
      </Section>
      {pages.length > 0 && (
        <Section title="Selected Pages" note="GA4 organic traffic">
          <DataTable
            id="pages"
            name="Selected pages"
            search="Search pages"
            pageSize={50}
            columns={[
              { label: "Page URL", format: "text" },
              { label: "Sessions", format: "count", exportLabel: "Organic Search sessions" },
              { label: "Previous", format: "count", exportLabel: "Organic Search sessions, previous period" },
              { label: "Change", format: "change", toned: true },
              { label: "Change %", format: "pct_change", toned: true },
              { label: "Legacy Users", format: "count", exportLabel: "First-visit organic users (legacy)" },
              { label: "Previous Users", format: "count", exportLabel: "First-visit organic users (legacy), previous period" },
            ]}
            rows={[...new Set(pages.map((r) => r.page))].map((page) => {
              const legacyUsers = pageValue(page, "first_visit_organic_users")!;
              return [page, ...changes(pageValue(page, "organic_sessions")!), num(legacyUsers.current), partial ? null : num(legacyUsers.previous)];
            })}
            sort={{ column: 1, descending: true }}
            note="Legacy users are people whose first-ever visit was organic, as in older client reports. They cannot be added across pages."
          />
        </Section>
      )}
      {platforms.length > 0 && (
        <Section title="AI and ChatGPT Traffic" note="GA4">
          <KpiCards
            items={[
              kpi("Identifiable AI Sessions", "sparkle", "count", ga4("identifiable_ai")),
              kpi("AI Share of Sessions", "percent", "percent", ga4("identifiable_ai", "share_of_sessions")),
              kpi("ChatGPT Sessions", "sparkle", "count", platforms.find((r) => r.item === "ChatGPT")),
              kpi("First-Visit ChatGPT Users (legacy)", "users", "count", users),
            ]}
          />
          <div className="mt-4 grid gap-6 xl:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-1 font-bold text-ink">Platforms</h3>
              <DataTable
                id="ai"
                name="AI platforms"
                columns={[{ label: "Platform", format: "text" }, ...changeColumns]}
                rows={platforms.filter((r) => r.item !== "all_platforms").map((r) => [r.item, ...changes(r)])}
                sort={{ column: 1, descending: true }}
              />
            </div>
            <div className="min-w-0">
              <h3 className="mb-1 font-bold text-ink">ChatGPT landing pages</h3>
              <DataTable
                id="chatgpt"
                name="ChatGPT landing pages"
                columns={[{ label: "Landing Page", format: "text" }, ...changeColumns]}
                rows={landing.map((r) => [r.item, ...changes(r)])}
                sort={{ column: 1, descending: true }}
                empty="No ChatGPT sessions in this period."
              />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Landing pages are those with ChatGPT sessions in this period; ChatGPT Analysis also lists pages seen only in the previous one. AI visits without identifiable source information cannot be measured.</p>
        </Section>
      )}
    </>
  );
}
