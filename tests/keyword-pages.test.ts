import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PageSeries, positionMovement } from "../src/lib/dashboard/calc";
import { formatValue } from "../src/lib/dashboard/format";
import { byImportance, keywordInsights, type KeywordFact, mainPageChanged, moved } from "../src/lib/dashboard/insights";
import { CATEGORY_DATES, resolveRange, type Selection, STANDARD_DATES, TARGETED_DATES } from "../src/lib/dashboard/ranges";
import { latestWindow, MAIN_PAGE_LISTS, mainPage, mainPageAverage, type PageDay, trackerWindows } from "../src/lib/main-page";
import { type DaysIndex, daysFile, derivedFiles, figuresFor } from "../src/lib/pipeline/derived";
import { KEYWORD_LISTS, type KeywordSlug } from "../src/lib/keyword-lists";
import { type Cell, header, mergeRows, schemaErrors, type Table } from "../src/lib/pipeline/datasets";
import { fetchGsc } from "../src/lib/pipeline/fetch";
import { nextSpan } from "../src/lib/pipeline/jobs";
import { buildKeywordPages, buildKeywordTracker, keywordPageJobs, pageKeywordKeys } from "../src/lib/pipeline/keyword-pages";
import { pageDetailProblems } from "../src/lib/pipeline/validate";
import type { TrackedKeyword } from "../src/lib/references";

const day = (page: string, impressions: number, position: number, clicks = 0): PageDay => ({ page, clicks, impressions, position });

test("the main page has the most impressions over the whole period, not the best place or the most days won", () => {
  // /a wins two of three days, /b wins the period, /c ranks best.
  const days = [day("/a", 6, 5), day("/b", 5, 20), day("/a", 6, 5), day("/b", 5, 20), day("/b", 30, 30), day("/c", 1, 1)];
  const main = mainPage(days)!;
  assert.equal(main.page, "/b");
  assert.equal(main.impressions, 40);
  assert.equal(main.position, (5 * 20 + 5 * 20 + 30 * 30) / 40, "weighted by impressions, not a mean of days");
  assert.equal(mainPage([]), null, "no page data is missing, not zero");
});

test("ties go to more clicks, then the address, whatever order the rows come in", () => {
  const tied = [day("/z", 10, 3), day("/m", 10, 4, 2), day("/a", 10, 9)];
  assert.equal(mainPage(tied)!.page, "/m");
  assert.equal(mainPage([...tied].reverse())!.page, "/m");
  const same = [day("/z", 10, 3), day("/a", 10, 9)];
  assert.equal(mainPage(same)!.page, "/a");
  assert.equal(mainPage([...same].reverse())!.page, "/a");
});

test("averages stored with four decimals rebuild the exact figure, so halves round the right way", () => {
  // Places 1, 1, 2 and 6 average exactly 2.5, though 1.3333 x 3 is not quite 4.
  assert.equal(mainPage([day("/a", 3, 1.3333), day("/a", 1, 6)])!.position, 2.5);
  assert.equal(formatValue(mainPage([day("/a", 3, 1.3333), day("/a", 1, 6)])!.position, "rank"), "3");
});

test("a category average counts every appearance of each main page once", () => {
  const [a, b] = [mainPage([day("/a", 90, 10)]), mainPage([day("/b", 10, 60)])];
  assert.equal(mainPageAverage([a, b, null]), 15, "not 35, the mean of the two");
  assert.equal(mainPageAverage([null]), null);
});

test("client windows: 30 days ending Saturday and Thursday to Wednesday, a week apart", () => {
  assert.deepEqual(latestWindow("rolling_30", "2026-12-28"), { start: "2026-11-27", end: "2026-12-26" });
  assert.deepEqual(latestWindow("rolling_30", "2026-12-26"), { start: "2026-11-27", end: "2026-12-26" });
  assert.deepEqual(latestWindow("rolling_30", "2026-12-25"), { start: "2026-11-20", end: "2026-12-19" });
  assert.deepEqual(latestWindow("week_thu_wed", "2026-12-28"), { start: "2026-12-17", end: "2026-12-23" });
  assert.deepEqual(latestWindow("week_thu_wed", "2026-12-30"), { start: "2026-12-24", end: "2026-12-30" });
  const all = trackerWindows("rolling_30", { start: "2025-09-01", end: "2026-12-28" });
  assert.equal(all[0].end, "2025-10-04", "no window starts before the data");
  for (const w of all) assert.equal(new Date(w.end).getUTCDay(), 6);
  assert.equal(new Set(all.map((w) => w.end)).size, all.length);
});

const COVERAGE = { start: "2025-09-01", end: "2026-12-28" };
const pick = (params: Parameters<typeof resolveRange>[0], rules = CATEGORY_DATES) => {
  const s = resolveRange(params, COVERAGE, rules) as Selection;
  return [s.preset, s.start, s.end, s.previous?.start, s.previous?.end, s.compared];
};

test("keyword pages open on the client's own periods and compare with one week earlier", () => {
  assert.deepEqual(pick({}), ["client-30", "2026-11-27", "2026-12-26", "2026-11-20", "2026-12-19", "week-earlier"]);
  assert.deepEqual(pick({}, TARGETED_DATES), ["week-thu-wed", "2026-12-17", "2026-12-23", "2026-12-10", "2026-12-16", "week-earlier"]);
  assert.equal(pick({}, STANDARD_DATES)[0], "previous-month", "other pages keep their default");
  assert.equal(pick({ range: "week-thu-wed" })[0], "client-30", "a choice carried from another page gives way");
  assert.equal(pick({ range: "client-30" }, TARGETED_DATES)[0], "week-thu-wed");
  assert.equal(pick({ range: "week-thu-wed" }, STANDARD_DATES)[0], "previous-month");
});

test("custom dates keep working, and the comparison can be chosen", () => {
  const october = { range: "custom", from: "2026-10-05", to: "2026-10-20" };
  assert.deepEqual(pick(october).slice(3), ["2026-09-19", "2026-10-04", "before"]);
  assert.deepEqual(pick({ ...october, compare: "week-earlier" }).slice(3), ["2026-09-28", "2026-10-13", "week-earlier"]);
  const report = { range: "custom", from: "2026-11-27", to: "2026-12-26" };
  assert.deepEqual(pick(report).slice(3), ["2026-11-20", "2026-12-19", "week-earlier"], "exactly one of the client's reports");
  assert.deepEqual(pick({ ...report, compare: "before" }).slice(3), ["2026-10-28", "2026-11-26", "before"]);
  assert.equal(pick({ ...report, compare: "week-earlier" }, STANDARD_DATES)[5], "before", "other pages are unchanged");
});

const keyword = (key: string, lists: string[]): TrackedKeyword => ({ key, originals: [key], lists });
const KEYWORDS = [keyword("ivr", ["Targeted Keywords", "Contact Center"]), keyword("dialer", ["Dialer", "Contact Center"]), keyword("only targeted", ["Targeted Keywords"])];
const ROWS: Cell[][] = [];
for (let d = Date.parse("2026-10-01"); d <= Date.parse("2026-11-30"); d += 864e5) {
  const date = new Date(d).toISOString().slice(0, 10);
  // From 1 November the second page is shown more often.
  ROWS.push([date, "india", "ivr", "/old", 0, 5, 8], [date, "india", "ivr", "/new", 0, date < "2026-11-01" ? 1 : 9, 20]);
}
const DAILY: Cell[][] = [...new Set(ROWS.map((r) => r[0]))].map((d) => [d, "india", "ivr", 0, 10, 12]);
const RAW: Table[] = [{ name: "keyword_page_daily", rows: ROWS }, { name: "keyword_daily", rows: DAILY }];
const tracker = buildKeywordTracker(RAW, KEYWORDS, { start: "2026-10-01", end: "2026-11-30" })[0];
const at = (name: string) => header("keyword_tracker").indexOf(name);

test("each window picks its own main page and keeps both addresses when it changes", () => {
  assert.deepEqual(schemaErrors(tracker), []);
  const rows = tracker.rows.filter((r) => r[at("period_type")] === "rolling_30" && r[at("keyword")] === "ivr");
  const changed = rows.filter((r) => r[at("page_change")] === "main page changed");
  assert.equal(changed.length, 1);
  assert.deepEqual([changed[0][at("previous_main_page")], changed[0][at("main_page")]], ["/old", "/new"]);
  assert.deepEqual([changed[0][at("previous_position")], changed[0][at("position")], changed[0][at("position_improvement")]], [8, 20, -12]);
  assert.equal(changed[0][at("keyword_average_position")], 12, "the average over all pages is kept beside it");
  const first = rows[0];
  assert.deepEqual([first[at("previous_position")], first[at("page_change")]], [null, "cannot compare"]);
});

test("a keyword without data stays unavailable, and targeted keywords never use the main page", () => {
  const missing = tracker.rows.find((r) => r[at("keyword")] === "dialer")!;
  assert.deepEqual([missing[at("position")], missing[at("main_page")], missing[at("main_page_selection")]], [null, null, "no page data"]);
  const targeted = tracker.rows.filter((r) => r[at("period_type")] === "week_thu_wed");
  assert.deepEqual([...new Set(targeted.map((r) => r[at("ranking_definition")]))], ["keyword_average_position"]);
  assert.ok(targeted.every((r) => r[at("main_page")] === null));
  assert.equal(targeted.find((r) => r[at("keyword")] === "ivr")![at("position")], 12);
  assert.ok(!tracker.rows.some((r) => r[at("period_type")] === "rolling_30" && r[at("keyword")] === "only targeted"));
});

test("older windows do not change when newer days arrive", () => {
  const later = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].flatMap((d): Cell[][] => [[d, "india", "ivr", "/other", 9, 900, 1]]);
  const next = buildKeywordTracker([{ name: "keyword_page_daily", rows: [...ROWS, ...later] }, RAW[1]], KEYWORDS, { start: "2026-10-01", end: "2026-12-05" })[0];
  const before = tracker.rows.map((r) => JSON.stringify(r));
  const after = new Set(next.rows.map((r) => JSON.stringify(r)));
  assert.ok(before.every((r) => after.has(r)));
  assert.ok(next.rows.length > tracker.rows.length);
  const merged = mergeRows("keyword_tracker", tracker.rows, next.rows.filter((r) => String(r[1]) >= "2026-10-29"));
  assert.deepEqual(schemaErrors({ name: "keyword_tracker", rows: merged }), [], "republishing adds no duplicates");
  assert.equal(merged.length, next.rows.length, "and keeps the older windows");
});

test("shared keywords are requested once, for India, by day, keyword and page", () => {
  assert.deepEqual(pageKeywordKeys(KEYWORDS), ["ivr", "dialer"]);
  const jobs = keywordPageJobs(COVERAGE, ["ivr", "dialer"]);
  assert.deepEqual(jobs[0].dimensions, ["date", "query", "page"]);
  assert.deepEqual(jobs[0].filters, [
    { dimension: "country", operator: "equals", expression: "ind" },
    { dimension: "query", operator: "includingRegex", expression: "^(ivr|dialer)$" },
  ]);
  assert.deepEqual([jobs[0].start, jobs.at(-1)!.end], [COVERAGE.start, COVERAGE.end]);
  jobs.slice(1).forEach((j, i) => assert.ok(j.start > jobs[i].end, "no day is asked for twice"));
});

test("a weekly run replaces the days it covers and adds the new ones", () => {
  const first = { start: "2026-12-01", end: "2026-12-10" };
  const next = nextSpan(first.end, "2026-12-14")!;
  const answer = (span: typeof first, impressions: number) => keywordPageJobs(span, ["ivr", "dialer"]).map((job): [string, { rows: { keys: string[]; clicks: number; impressions: number; position: number }[]; returned: number }] => {
    const rows = [];
    for (let d = Date.parse(job.start); d <= Date.parse(job.end); d += 864e5) rows.push({ keys: [new Date(d).toISOString().slice(0, 10), "ivr", "/a"], clicks: 0, impressions, position: 2 });
    return [job.id, { rows, returned: rows.length }];
  });
  const table = buildKeywordPages({ spans: [first, next], gsc: new Map([...answer(first, 1), ...answer(next, 7)]) }, KEYWORDS);
  assert.deepEqual(schemaErrors(table), []);
  assert.equal(table.rows.length, 14);
  assert.deepEqual(table.rows.map((r) => r[5]), [1, 1, 1, ...Array(11).fill(7)]);
});

test("every page of a long response is read", async () => {
  const home = process.cwd();
  const dir = mkdtempSync(path.join(os.tmpdir(), "acefone-"));
  process.chdir(dir);
  try {
    const asked: { startRow: number; type: string }[] = [];
    const total = 25_000 + 40;
    const gsc = {
      searchanalytics: {
        query: async ({ requestBody: b }: { requestBody: { startRow: number; rowLimit: number; type: string } }) => {
          asked.push({ startRow: b.startRow, type: b.type });
          return { data: { rows: Array.from({ length: Math.min(b.rowLimit, total - b.startRow) }, (_, i) => ({ keys: ["2026-12-01", "ivr", `/p${b.startRow + i}`], clicks: 0, impressions: 1, position: 1 })) } };
        },
      },
    } as unknown as Parameters<typeof fetchGsc>[0];
    const { result } = await fetchGsc(gsc, "https://example.com/", keywordPageJobs({ start: "2026-12-01", end: "2026-12-01" }, ["ivr"])[0]);
    assert.equal(result.rows.length, total);
    assert.equal(new Set(result.rows.map((r) => r.keys[2])).size, total);
    assert.deepEqual(asked, [{ startRow: 0, type: "web" }, { startRow: 25_000, type: "web" }]);
  } finally {
    process.chdir(home);
    rmSync(dir, { recursive: true });
  }
});

test("a response Google cut short is caught by comparing it with the keyword totals", () => {
  const record = (date: string, impressions: number) => ({ date, keyword: "ivr", impressions, clicks: 0 });
  const tracked = new Set(["ivr"]);
  assert.deepEqual(pageDetailProblems([record("2026-12-01", 5)], [record("2026-12-01", 3), record("2026-12-01", 4)], tracked), []);
  assert.match(pageDetailProblems([record("2026-12-01", 5)], [record("2026-12-01", 3)], tracked)[0], /add to less/);
  assert.match(pageDetailProblems([record("2026-12-01", 5), record("2026-12-02", 1)], [record("2026-12-01", 5)], tracked)[0], /no page rows/);
});

const series = new PageSeries({ columns: header("keyword_page_daily"), rows: ROWS });

test("chart points inside a period follow that period's main page, never each day's winner", () => {
  const period = { start: "2026-10-20", end: "2026-11-15" };
  assert.equal(series.main("ivr", period)!.page, "/new");
  const october = { start: "2026-10-20", end: "2026-10-20" };
  assert.equal(series.main("ivr", october)!.page, "/old", "this day's own winner");
  assert.equal(series.on("ivr", "/new", october)!.position, 20, "the point still follows the period's page");
  assert.equal(series.main("unknown", period), null);
});

const fact = (name: string, impressions: number, now: number | null, old: number | null, mainPage?: KeywordFact["mainPage"]): KeywordFact => ({
  name,
  mainPage,
  now: { clicks: 0, impressions, ctr: 0, position: now },
  old: { clicks: 0, impressions: 1, ctr: 0, position: old },
  movement: positionMovement(now, old),
  gain: now === null || old === null ? null : old - now,
});

test("keywords are chosen by their own impressions, and moves use exact main page positions", () => {
  const facts = [fact("small", 10, 1, 50), fact("big", 900, 13.8, 13.9), fact("gone", 0, null, 4)];
  assert.deepEqual(byImportance(facts).map((f) => f.name), ["big", "small", "gone"]);
  assert.deepEqual(moved(facts, "improved").map((f) => f.name), ["big", "small"], "13.9 to 13.8 reads 14 to 14 but did improve");
  assert.deepEqual(moved(facts, "declined"), [], "a missing ranking is not a loss");
});

test("a move between two pages is never described as one page moving", () => {
  const facts = [fact("ivr", 9, 20, 8, { now: "/new", old: "/old" })];
  assert.ok(mainPageChanged(facts[0]));
  assert.ok(!mainPageChanged({ mainPage: { now: "/a", old: "/a" } }) && !mainPageChanged({ mainPage: { now: "/a", old: null } }) && !mainPageChanged({}));
  const total = { clicks: 0, impressions: 9, ctr: 0, position: 20 };
  const said = JSON.stringify(keywordInsights(facts, total, { ...total, position: 8 }, "November", true));
  assert.match(said, /compares two different pages/);
  assert.match(said, /Main page position slipped from 8 to 20/);
  assert.doesNotMatch(said, /impression/i);
});

test("the category view reports main page position everywhere, and targeted keywords never do", () => {
  assert.deepEqual(MAIN_PAGE_LISTS, ["Cloud Telephony", "AI Voice Agent", "Dialer", "Contact Center"]);
  // One category index is built per page; only the targeted one leaves pages out and reports the average.
  const table = (name: string) => ({ columns: header(name), rows: name === "keyword_daily" ? [["2026-12-23", "india", "a", 1, 30, 10]] : [["2026-12-23", "india", "a", "/x", 1, 20, 4], ["2026-12-23", "india", "a", "/y", 0, 10, 22]] }) as { columns: string[]; rows: Cell[][] };
  const keywords = [{ key: "a", originals: ["a"], lists: ["Targeted Keywords", ...MAIN_PAGE_LISTS] }];
  const files = derivedFiles({ table, keywords, range: { start: "2026-12-01", end: "2026-12-26" }, missing: [] });
  for (const slug of Object.keys(KEYWORD_LISTS) as KeywordSlug[]) {
    const [figure] = figuresFor(files.get(daysFile(slug))!() as DaysIndex, slug, { start: "2026-12-20", end: "2026-12-26" });
    assert.deepEqual([figure.position, figure.average, figure.page], slug === "targeted" ? [10, 10, null] : [4, 10, "/x"], slug);
  }
});
