import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { addDays } from "../src/lib/dates";
import { ALL_PLATFORMS, CLIENT_BRAND_REGEX, CLIENT_PLATFORMS, clientPlatformOf, FIRST_USER_CHATGPT, isGeography, REGISTRY, sectionFilter } from "../src/lib/client-metrics";
import { ClickSeries, PeopleSeries } from "../src/lib/dashboard/calc";
import { describeDelta, exactNote, formatValue } from "../src/lib/dashboard/format";
import { byImportance, keywordInsights, type KeywordFact, moved } from "../src/lib/dashboard/insights";
import { resolveRange, type Selection } from "../src/lib/dashboard/ranges";
import { buildClient, buildClientReport, clientGa4Plan, clientGscJobs, type ClientInputs, families, presetWindows, rollingWindows } from "../src/lib/pipeline/client";
import { mergeRows, schemaErrors } from "../src/lib/pipeline/datasets";
import { ga4Request, type Ga4Result, type GscResult, windowName } from "../src/lib/pipeline/fetch";
import { ga4AdditionJobs, gscAdditionJobs, nextSpan, overlayGa4, overlayGsc, seriesOf } from "../src/lib/pipeline/jobs";

const PAGES = ["/", "/apps/", "/blog/a/"];
const HISTORY = "2026-09-01";
const SPAN = { start: HISTORY, end: "2026-12-27" };
const plan = clientGa4Plan(SPAN, HISTORY, PAGES);
const jobOf = (id: string) => plan.find((p) => p.job.id.endsWith(id))!.job;
const fields = (id: string) => jobOf(id).filters.map((f) => f.field);

test("Organic and Direct are separate series that use first-user channels and total users", () => {
  const job = jobOf("acquisition-worldwide-month");
  assert.equal(job.metric, "totalUsers");
  assert.deepEqual(job.filters, [{ field: "firstUserPrimaryChannelGroup", values: ["Organic Search", "Direct"] }]);
  assert.ok(job.dimensions.includes("firstUserPrimaryChannelGroup"), "one row each, so the two are never combined");
  assert.ok(plan.every((p) => p.job.metric === "totalUsers"));
});

test("filters that only sat in the client's editor are never applied", () => {
  const used = plan.flatMap((p) => p.job.filters.map((f) => f.field));
  assert.ok(!used.some((f) => f.startsWith("sessionDefaultChannel")), "not an applied filter on any client report");
  assert.deepEqual(fields("chatgpt-pages-worldwide-month"), ["firstUserSourceMedium"]);
  assert.deepEqual(FIRST_USER_CHATGPT, { field: "firstUserSourceMedium", contains: "chatgpt", caseSensitive: true });
  assert.deepEqual(fields("client-2026-12-27-pages-worldwide-month"), ["sessionMedium", "firstUserPrimaryChannelGroup", "landingPage"]);
  assert.ok(REGISTRY.find((r) => r.id === "organic_section_users")!.notApplied.includes("sessionDefaultChannelGrouping"));
});

test("client definitions never share a name with the session datasets", () => {
  assert.equal(new Set(REGISTRY.map((r) => r.id)).size, REGISTRY.length);
  for (const f of families(PAGES)) assert.ok(REGISTRY.some((r) => r.id === f.definition), f.definition);
  assert.ok(!REGISTRY.some((r) => /session/.test(r.id)));
});

test("Others is asked for directly as every remaining country", () => {
  const body = JSON.stringify(ga4Request(jobOf("acquisition-others-month")));
  assert.match(body, /"notExpression":\{"filter":\{"fieldName":"country","inListFilter":\{"values":\["India","United States","United Kingdom"\]/);
  assert.equal(fields("acquisition-worldwide-month").includes("country"), false, "worldwide has no country condition");
  const others = clientGscJobs({ start: "2026-12-01", end: "2026-12-02" }).find((j) => j.id.endsWith("others-overall"))!;
  assert.deepEqual(others.filters.map((f) => `${f.operator} ${f.expression}`), ["notEquals ind", "notEquals usa", "notEquals gbr"]);
  assert.ok(isGeography("others") && !isGeography("france") && !isGeography("toString") && !isGeography(undefined));
});

test("sections match like the client's table search: Home exactly, the rest by containing the path", () => {
  assert.deepEqual(sectionFilter("home", "unifiedPagePathScreen"), { field: "unifiedPagePathScreen", exact: "/" });
  assert.deepEqual(sectionFilter("blog", "unifiedPagePathScreen"), { field: "unifiedPagePathScreen", contains: "/blog" });
  const body = JSON.stringify(ga4Request(jobOf("section-products-worldwide-month")));
  assert.match(body, /"fieldName":"unifiedPagePathScreen","stringFilter":\{"matchType":"CONTAINS","value":"\/products","caseSensitive":false\}/);
  assert.ok(!jobOf("section-products-worldwide-month").dimensions.includes("unifiedPagePathScreen"), "distinct people, not a sum of pages");
});

test("AI platforms are recognised by source, and Copilot stays outside the client's four", () => {
  assert.equal(clientPlatformOf("chatgpt.com / referral"), "ChatGPT");
  assert.equal(clientPlatformOf("perplexity / (not set)"), "Perplexity");
  assert.equal(clientPlatformOf("business.gemini.google / referral"), "Gemini");
  assert.equal(clientPlatformOf("claude.ai / ai-assistant"), "Claude");
  assert.equal(clientPlatformOf("copilot.com / referral"), "Copilot");
  assert.equal(clientPlatformOf("google / organic"), null);
  assert.deepEqual([...CLIENT_PLATFORMS], ["ChatGPT", "Perplexity", "Gemini", "Claude"]);
  assert.ok(ALL_PLATFORMS.includes("Copilot"));
});

test("the client's brand rule is used exactly as given", () => {
  assert.equal(CLIENT_BRAND_REGEX, "acefone|acef|acep|ace f|ace p");
  const job = clientGscJobs({ start: "2026-10-16", end: "2026-11-14" }).find((j) => j.id.endsWith("india-client_branded"))!;
  assert.deepEqual(job.filters, [
    { dimension: "country", operator: "equals", expression: "ind" },
    { dimension: "query", operator: "includingRegex", expression: CLIENT_BRAND_REGEX },
  ]);
});

test("tracker windows are 30 days ending on Saturday, whatever day collection runs", () => {
  const windows = rollingWindows({ start: "2026-12-20", end: "2026-12-27" }, HISTORY);
  assert.deepEqual(windows.map(windowName), ["2026-11-27_2026-12-26"]);
  assert.equal(rollingWindows({ start: "2026-09-01", end: "2026-09-29" }, "2026-09-01").length, 0, "a window may not start before the history");
  assert.ok(rollingWindows(SPAN, HISTORY).every((w) => new Date(w.end).getUTCDay() === 6));
  const presets = presetWindows("2026-12-27", HISTORY).map(windowName);
  for (const w of ["2026-11-28_2026-12-27", "2026-12-21_2026-12-27", "2026-12-01_2026-12-27", "2026-11-01_2026-11-27"]) assert.ok(presets.includes(w), w);
});

test("dates that serve two purposes are requested once", () => {
  for (const { job } of clientGa4Plan({ start: HISTORY, end: "2026-12-26" }, HISTORY, PAGES)) {
    if (!job.windows) continue;
    assert.ok(job.windows.length <= 4);
    assert.equal(new Set(job.windows.map(windowName)).size, job.windows.length);
  }
});

/** Answers every planned report with one row per named item, so the build can run without Google. */
function answers(spans: ClientInputs["spans"], value: (span: number) => number): ClientInputs {
  const flags = { sampled: false, thresholded: false, otherRow: false };
  const compact = (d: string) => d.replaceAll("-", "");
  const ga4 = new Map<string, Ga4Result>();
  spans.ga4.forEach((span, i) => {
    for (const { job, part, collected, periods, family } of clientGa4Plan(span, spans.ga4[0].start, PAGES)) {
      if (family.id !== "acquisition") {
        ga4.set(job.id, { rows: [], flags, parts: 1 });
        continue;
      }
      const at = collected === "windows" ? job.windows!.map(windowName) : collected === "month" ? periods.map((p) => compact(p.start).slice(0, 6)) : collected === "day" ? [compact(span.end)] : [];
      ga4.set(job.id, {
        flags,
        parts: 1,
        rows: at.map((p) => {
          const own = [...(part.dimension ? ["India"] : []), "Organic Search"];
          return { d: collected !== "windows" ? [p, ...own] : job.windows!.length > 1 ? [...own, p] : own, v: value(i) };
        }),
      });
    }
  });
  const gsc = new Map<string, GscResult>(spans.gsc.flatMap(clientGscJobs).map((j) => [j.id, { returned: 1, rows: [{ keys: [j.end], clicks: 5, impressions: 9, position: 1 }] }]));
  return { spans, ga4, gsc };
}

test("a weekly run revises recent periods, adds new ones and never duplicates a row", () => {
  const first = { ga4: [SPAN], gsc: [SPAN] };
  const next = nextSpan(SPAN.end, "2027-01-03")!;
  assert.deepEqual(next, { start: "2026-12-21", end: "2027-01-03" });
  assert.equal(nextSpan("2026-12-27", "2026-12-27"), null, "nothing new, nothing requested");
  const [daily, period] = buildClient(answers({ ga4: [SPAN, next], gsc: [SPAN, next] }, (i) => (i === 0 ? 100 : 200)), PAGES);
  assert.deepEqual([...schemaErrors(daily), ...schemaErrors(period)], []);
  const value = (type: string, start: string) => period.rows.filter((r) => r[0] === "acquisition_users" && r[1] === "india" && r[2] === "organic_search" && r[3] === type && r[4] === start).map((r) => r[9]);
  assert.deepEqual(value("month", "2026-11-01"), [100], "an old month is untouched");
  assert.deepEqual(value("month", "2026-12-01"), [200], "the month the run touches is replaced");
  assert.deepEqual(value("rolling_30", "2026-12-04"), [200], "the new Saturday is added");
  const presets = period.rows.filter((r) => r[3] === "preset").map((r) => `${r[4]}_${r[5]}`);
  assert.ok(presets.includes("2026-12-05_2027-01-03") && !presets.includes("2026-11-28_2026-12-27"), "the last 30 days follow the newest date");
  assert.ok(clientGa4Plan(next, HISTORY, PAGES).length < clientGa4Plan(SPAN, HISTORY, PAGES).length);
  assert.ok(buildClient(answers(first, () => 1), PAGES)[1].rows.every((r) => r.length === 10));
});

test("the earlier datasets are topped up the same way", () => {
  const span = { start: "2026-12-21", end: "2027-01-03" };
  const ga4 = ga4AdditionJobs(span, PAGES);
  assert.equal(new Set(ga4.map((j) => j.id)).size, ga4.length);
  assert.ok(ga4.every((j) => /^ga4\/add-2027-01-03-/.test(j.id)));
  assert.equal(seriesOf("ga4/add-2027-01-03-total-day"), "ga4/total-day");
  const month = ga4.find((j) => j.id.endsWith("total-month"))!;
  assert.equal(month.start, "2026-12-01", "a month is asked for whole");
  assert.deepEqual(overlayGa4(month, [{ d: ["202611"], v: 1 }, { d: ["202612"], v: 2 }], [{ d: ["202612"], v: 9 }, { d: ["202701"], v: 3 }]).map((r) => [r.d[0], r.v]), [["202611", 1], ["202612", 9], ["202701", 3]]);
  const gsc = gscAdditionJobs(span, ["ivr"]);
  const days = gsc.find((j) => j.id.endsWith("daily-india-all"))!;
  assert.deepEqual(overlayGsc(days, [{ keys: ["2026-12-20"] }, { keys: ["2026-12-21"] }], [{ keys: ["2026-12-21"] }]).map((r) => r.keys[0]), ["2026-12-20", "2026-12-21"]);
});

test("every Tuesday of a year asks for valid, separate reports, also when no month ends in between", () => {
  let end = "2026-12-27";
  for (let tuesday = "2027-01-05"; tuesday < "2028-01-01"; tuesday = addDays(tuesday, 7)) {
    const span = nextSpan(end, addDays(tuesday, -3))!;
    const jobs = [...ga4AdditionJobs(span, PAGES), ...clientGa4Plan(span, HISTORY, PAGES).map((p) => p.job), ...gscAdditionJobs(span, ["ivr"]), ...clientGscJobs(span)];
    assert.equal(new Set(jobs.map((j) => j.id)).size, jobs.length, tuesday);
    assert.ok(jobs.every((j) => j.start <= j.end), tuesday);
    assert.ok(jobs.some((j) => j.id.endsWith("total-month")), "the month under way is always brought up to date");
    end = span.end;
  }
});

test("republishing client rows keeps older history and adds no duplicates", () => {
  const row = (date: string, value: number) => [date, "gsc_clicks", "india", "overall", value];
  const merged = mergeRows("client_daily", [row("2026-12-01", 1), row("2026-12-02", 2)], [row("2026-12-02", 5), row("2026-12-03", 6)]);
  assert.deepEqual(merged.map((r) => [r[0], r[4]]), [["2026-12-01", 1], ["2026-12-02", 5], ["2026-12-03", 6]]);
  assert.match(schemaErrors({ name: "client_daily", rows: [row("2026-12-01", 1), row("2026-12-01", 2)] })[0], /duplicate key/);
  assert.equal(buildClientReport([], PAGES).length, 0, "nothing is published before the client data exists");
});

const table = (columns: string[], rows: (string | number)[][]) => ({ columns, rows });
const people = new PeopleSeries(
  table(["definition", "geography", "item", "period_type", "period_start", "period_end", "report_date", "data_through", "status", "value"], [
    ["acquisition_users", "india", "organic_search", "rolling_30", "2026-11-27", "2026-12-26", "2026-12-26", "2026-12-26", "complete", 4772],
    ["selected_page_users", "worldwide", "/", "week_sun_sat", "2026-12-20", "2026-12-26", "2026-12-26", "2026-12-26", "complete", 273],
  ]),
  table(["date", "definition", "geography", "item", "value"], [
    ["2026-12-25", "acquisition_users", "india", "organic_search", 200],
    ["2026-12-26", "acquisition_users", "india", "organic_search", 210],
  ]),
);

test("people are never added up: only periods GA4 counted have a total", () => {
  const of = (start: string, end: string) => people.value("acquisition_users", "india", "organic_search", { start, end });
  assert.equal(of("2026-11-27", "2026-12-26"), 4772);
  assert.equal(of("2026-12-25", "2026-12-25"), 200);
  assert.equal(of("2026-12-25", "2026-12-26"), null, "not 410");
  assert.equal(people.value("selected_page_users", "worldwide", "/apps/", { start: "2026-12-20", end: "2026-12-26" }), 0, "covered, so a true zero");
  assert.equal(people.value("acquisition_users", "india", "organic_search", null), null);
});

test("branded share is branded clicks over all clicks for the same dates and country", () => {
  const clicks = new ClickSeries(
    table(["date", "geography", "segment", "clicks"], [["2026-11-14", "india", "all", 5079], ["2026-11-14", "india", "branded", 1]]),
    table(["date", "definition", "geography", "item", "value"], [["2026-11-14", "gsc_clicks", "india", "client_branded", 2478]]),
  );
  const day = { start: "2026-11-14", end: "2026-11-14" };
  const { share, other } = clicks.branded("india", day);
  assert.equal((share! * 100).toFixed(2), "48.79");
  assert.equal(other, 5079 - 2478);
  assert.equal(clicks.branded("india", { start: "2026-11-13", end: "2026-11-14" }).share, null, "a missing day gives no total");
});

test("tracker date choices end on the last Saturday and compare as the client does", () => {
  const coverage = { start: "2025-09-01", end: "2026-12-28" };
  const month = resolveRange({ range: "client-30" }, coverage) as Selection;
  assert.deepEqual([month.start, month.end, month.previous], ["2026-11-27", "2026-12-26", { start: "2026-11-20", end: "2026-12-19" }]);
  const week = resolveRange({ range: "client-7" }, coverage) as Selection;
  assert.deepEqual([week.start, week.end, week.previous], ["2026-12-20", "2026-12-26", { start: "2026-12-13", end: "2026-12-19" }]);
  assert.equal((resolveRange({ range: "client-7" }, { ...coverage, end: "2026-12-26" }) as Selection).end, "2026-12-26");
});

test("positions show as whole numbers while changes use the exact average", () => {
  assert.deepEqual([4.32, 7.81, 12.49].map((v) => formatValue(v, "rank")), ["4", "8", "12"]);
  assert.equal(formatValue(null, "rank"), "N/A");
  assert.equal(formatValue(0.8, "rank_change"), "+<1", "4.4 to 3.6 reads 4 → 4, but it did move");
  assert.equal(formatValue(-0.8, "rank_change"), "-<1");
  assert.deepEqual([formatValue(4.15, "rank_change"), formatValue(-1.84, "rank_change"), formatValue(0.02, "rank_change")], ["+4", "-2", "0"]);
  assert.equal(exactNote(4.32, "rank"), "Exact average: 4.32");
  assert.equal(exactNote(5, "count"), undefined);
  assert.equal(describeDelta(3.6, 4.4, "rank")!.text, "Slightly better");
  assert.equal(describeDelta(14.6, 18.75, "rank")!.text, "4 places better");
});

const fact = (name: string, impressions: number | null, now: number | null, old: number | null, clicks = 0): KeywordFact => ({
  name,
  now: { clicks, impressions, ctr: 0, position: now },
  old: { clicks: 0, impressions: old === null ? null : 99_999, ctr: 0, position: old },
  movement: now === null || old === null ? "unknown" : now < old ? "improved" : "declined",
  gain: now === null || old === null ? null : old - now,
});

test("keywords rank by current impressions only, with fixed tie-breaking", () => {
  const facts = [fact("b", 50, 5, 9), fact("a", 50, 5, 9), fact("clicked", 50, 5, 9, 3), fact("top", 900, 8, 9), fact("gone", null, null, 2), fact("worse", 700, 9, 4)];
  assert.deepEqual(byImportance(facts).map((f) => f.name), ["top", "worse", "clicked", "a", "b", "gone"]);
  assert.deepEqual(byImportance([...facts].reverse()).map((f) => f.name), ["top", "worse", "clicked", "a", "b", "gone"]);
  assert.deepEqual(moved(facts, "improved").map((f) => f.name), ["top", "clicked", "a", "b"]);
  assert.deepEqual(moved(facts, "declined").map((f) => f.name), ["worse"], "a missing ranking is not a loss");
});

test("keyword pages never mention impressions", () => {
  const facts = [fact("ivr", 217, 24.53, 7.42), fact("dialer", 115, 33.08, 54.31)];
  const total = { clicks: 1, impressions: 332, ctr: 0, position: 27 };
  const said = JSON.stringify(keywordInsights(facts, total, { ...total, position: 31 }, "October 2026"));
  assert.doesNotMatch(said, /impression|217|115|332/i);
  assert.match(said, /Position 7 to 25/);
  const view = readFileSync("src/components/views/keywords.tsx", "utf8");
  assert.doesNotMatch(view, /label: "Impressions"|mImpressions|IMPRESSIONS_NOTE/);
  assert.doesNotMatch(readFileSync("src/components/gain-loss.tsx", "utf8"), /impressions/i);
});

test("switching a page off keeps its route and code", () => {
  assert.ok(existsSync("src/app/visibility/chatgpt/page.tsx"));
  assert.match(readFileSync("src/components/views/ga4.tsx", "utf8"), /export async function ChatgptAnalysis/);
});
