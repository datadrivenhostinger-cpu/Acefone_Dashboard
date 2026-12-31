import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { NextRequest } from "next/server";
import { buckets, Ga4Series, GscSeries, positionMovement, trend } from "../src/lib/dashboard/calc";
import { areaPath, axis, indexed, type Point, smoothPath } from "../src/lib/dashboard/chart";
import { crc32, fileName, safeText, sheetNames, toCsv, toXlsx } from "../src/lib/dashboard/export";
import { FEATURES, isDisabledRoute, LANDING } from "../src/lib/dashboard/features";
import { describeDelta, formatKpi, formatValue, pageName } from "../src/lib/dashboard/format";
import { changeInsight, keywordInsights, type KeywordFact, moved, movers, searchInsights } from "../src/lib/dashboard/insights";
import { NAV, navFor } from "../src/lib/dashboard/nav";
import { formatRange, presetDates, previousDates, resolveRange, type Selection } from "../src/lib/dashboard/ranges";
import { proxy } from "../src/proxy";
import { ga4PeriodStart, sunSatWeeks } from "../src/lib/periods";
import { ga4BackfillJobs, ga4SunSatJobs, gscBackfillJobs, seriesOf } from "../src/lib/pipeline/jobs";
import { isBranded } from "../src/lib/rules";

const COVERAGE = { start: "2025-09-01", end: "2026-12-28" };
const ok = (value: ReturnType<typeof resolveRange>) => {
  assert.ok(!("error" in value));
  return value as Selection;
};

test("presets count back from the latest date with data", () => {
  assert.deepEqual(presetDates("previous-month", "2026-12-28"), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(presetDates("previous-month", "2026-11-30"), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(presetDates("this-month", "2026-12-28"), { start: "2026-12-01", end: "2026-12-28" });
  assert.deepEqual(presetDates("last-7", "2026-12-28"), { start: "2026-12-22", end: "2026-12-28" });
  assert.deepEqual(presetDates("last-12-months", "2026-12-28"), { start: "2025-12-29", end: "2026-12-28" });
});

test("previous periods match like with like", () => {
  assert.deepEqual(previousDates({ start: "2026-11-01", end: "2026-11-30" }), { start: "2026-10-01", end: "2026-10-31" });
  assert.deepEqual(previousDates({ start: "2026-01-01", end: "2026-03-31" }), { start: "2025-10-01", end: "2025-12-31" });
  assert.deepEqual(previousDates({ start: "2026-12-22", end: "2026-12-28" }), { start: "2026-12-15", end: "2026-12-21" });
  assert.deepEqual(previousDates({ start: "2026-12-01", end: "2026-12-28" }, true), { start: "2026-11-01", end: "2026-11-28" });
  assert.deepEqual(previousDates({ start: "2026-03-01", end: "2026-03-30" }, true), { start: "2026-02-01", end: "2026-02-28" });
});

test("the default is the latest complete month, and September lets October be compared", () => {
  const start = ok(resolveRange({}, COVERAGE));
  assert.equal(start.preset, "previous-month");
  assert.equal(formatRange(start), "Nov 1–30, 2026");
  const october = ok(resolveRange({ from: "2025-10-01", to: "2025-10-31" }, COVERAGE));
  assert.deepEqual(october.previous, { start: "2025-09-01", end: "2025-09-30" });
});

test("requested dates are never changed, only described", () => {
  const partial = ok(resolveRange({ range: "custom", from: "2026-12-20", to: "2027-01-05" }, COVERAGE));
  assert.deepEqual([partial.start, partial.end, partial.coverage, partial.coveredDays, partial.days], ["2026-12-20", "2027-01-05", "partial", 9, 17]);
  assert.equal(partial.previous, null);
  assert.equal(ok(resolveRange({ from: "2024-01-01", to: "2024-01-31" }, COVERAGE)).coverage, "none");
  assert.equal(ok(resolveRange({ range: "last-12-months" }, COVERAGE)).previous, null);
  for (const bad of [{ from: "2026-02-30", to: "2026-03-01" }, { from: "2026-03-02", to: "2026-03-01" }, { from: "x" }, { range: "forever" }]) {
    assert.ok("error" in resolveRange(bad, COVERAGE), JSON.stringify(bad));
  }
});

const gscTable = {
  columns: ["date", "geography", "keyword", "clicks", "impressions", "position"],
  rows: [
    ["2026-11-02", "india", "a", 1, 10, 2],
    ["2026-11-02", "india", "b", 0, 90, 12],
    ["2026-11-03", "india", "a", 0, 10, 4],
  ],
};

test("Search Console totals are weighted, and missing data stays unavailable", () => {
  const series = new GscSeries(gscTable, (r) => ["all", `k:${r.keyword}`]);
  const day = { start: "2026-11-02", end: "2026-11-02" };
  assert.deepEqual(series.total("all", day), { clicks: 1, impressions: 100, ctr: 0.01, position: 11 });
  assert.deepEqual(series.total("k:a", { start: "2026-11-01", end: "2026-11-30" }).position, 3);
  assert.equal(series.total("k:b", { start: "2026-11-03", end: "2026-11-03" }).clicks, null);
  assert.equal(series.total("k:missing", day).position, null);
});

const ga4 = () =>
  new Ga4Series(
    {
      columns: ["period_type", "period_start", "period_end", "data_through", "geography", "segment", "item", "metric", "value"],
      rows: [
        ["week", "2026-11-02", "2026-11-08", "2026-11-08", "worldwide", "traffic", "total", "sessions", 95],
        ["week", "2026-11-09", "2026-11-15", "2026-11-15", "worldwide", "traffic", "total", "sessions", 80],
        ["week", "2026-11-02", "2026-11-08", "2026-11-08", "worldwide", "selected_page", "/", "first_visit_organic_users", 7],
      ],
    },
    [{ segment: "traffic", item: "segment", value: "sessions", table: { columns: ["date", "segment", "sessions"], rows: [["2026-11-02", "total", 60], ["2026-11-03", "total", 40]] } }],
  );

test("GA4 uses its own period totals and never mixes counting methods", () => {
  const series = ga4();
  const [w1, w2, odd] = [
    { start: "2026-11-02", end: "2026-11-08" },
    { start: "2026-11-09", end: "2026-11-15" },
    { start: "2026-11-02", end: "2026-11-03" },
  ];
  assert.equal(series.basisFor(w2, w1), "exact");
  assert.equal(series.sessions("traffic", "total", w1, "exact"), 95);
  assert.equal(series.basisFor(w1, odd), "daily_sum");
  assert.equal(series.sessions("traffic", "total", odd, "daily_sum"), 100);
});

test("users exist only for whole periods, and a covered period without a row is a real zero", () => {
  const series = ga4();
  const users = (start: string, end: string) => series.exactValue("selected_page", "/", "first_visit_organic_users", { start, end });
  assert.equal(users("2026-11-02", "2026-11-08"), 7);
  assert.equal(users("2026-11-09", "2026-11-15"), 0);
  assert.equal(users("2026-11-02", "2026-11-15"), null);
});

test("weekly groups are Monday to Sunday and mark short ends", () => {
  const list = buckets({ start: "2026-11-01", end: "2026-11-30" }, "week", () => ({}));
  assert.deepEqual(list.map((b) => [b.start, b.days, b.whole]), [
    ["2026-11-01", 1, false],
    ["2026-11-02", 7, true],
    ["2026-11-09", 7, true],
    ["2026-11-16", 7, true],
    ["2026-11-23", 7, true],
    ["2026-11-30", 1, false],
  ]);
  assert.equal(trend({ start: "2026-11-01", end: "2026-11-30" }, () => ({})).month.length, 1);
});

test("a lower position is an improvement", () => {
  assert.equal(positionMovement(5, 8), "improved");
  assert.equal(positionMovement(8, 5), "declined");
  assert.equal(positionMovement(null, 5), "unknown");
  assert.deepEqual(describeDelta(7.04, 6.97, "position"), { text: "0.07 positions worse", tone: "bad", direction: null });
  assert.equal(describeDelta(5, 8, "position")!.tone, "good");
  assert.deepEqual(describeDelta(0.0149, 0.0144, "percent"), { text: "0.05 pp", tone: "good", direction: "up" });
  assert.equal(describeDelta(5, 0, "count")!.text, "New, from zero");
  assert.equal(describeDelta(null, 3, "count"), null);
  assert.equal(formatValue(null, "position"), "N/A");
  assert.equal(formatValue(11.694981, "position"), formatValue(11.695, "position"));
  assert.equal(formatKpi(1_152_000, "count"), "1.15M");
});

test("the brand rule keeps Acefone and Servetel spellings and drops lookalikes", () => {
  for (const q of ["acefone", "Acefone login", "acephone", "ace phone", "ace fone", "acefon", "acfone", "acefoen", "servetel.in", "https://console.acefone.in/dialer", "download acefone"]) {
    assert.ok(isBranded(q), q);
  }
  for (const q of ["trace phone number", "google workspace phone integration", "spacefone", "tracfone wifi", "acephonegames.com", "ace forwarding", "one place for all", "ace phonepe login"]) {
    assert.ok(!isBranded(q), q);
  }
});

test("Sunday-Saturday weeks map from GA4 weeks, and the New Year week is requested directly", () => {
  assert.equal(ga4PeriodStart("week_sun_sat", "202652"), "2026-12-20");
  assert.equal(ga4PeriodStart("week_sun_sat", "202602"), "2026-01-04");
  const weeks = sunSatWeeks("2025-09-01", "2026-12-27");
  assert.deepEqual([weeks[0].start, weeks.at(-1)!.end], ["2025-09-07", "2026-12-26"]);
  const split = ga4SunSatJobs("2025-09-01", "2026-12-27", ["/"]).filter((j) => j.grain === "none");
  assert.ok(split.length > 0 && split.every((j) => j.start === "2025-12-28" && j.end === "2026-01-03"));
});

test("a backfill never repeats dates already retrieved", () => {
  const main = { start: "2025-09-29", end: "2026-12-28" };
  const gsc = gscBackfillJobs("2025-09-01", main, ["a"]);
  const months = gsc.filter((j) => j.id.includes("/backfill-top-"));
  assert.ok(gsc.filter((j) => !months.includes(j)).every((j) => j.end === "2025-09-28"));
  assert.ok(months.length === 4 && months.every((j) => j.start === "2025-09-01" && j.end === "2025-09-30"));
  assert.ok(ga4BackfillJobs("2025-09-01", main, ["/"]).every((j) => j.end === (j.grain === "month" ? "2025-09-30" : "2025-09-28")));
  assert.equal(seriesOf(gsc[0].id), "gsc/daily-india-all");
});

const sheet = {
  name: "Keywords",
  about: [["Report", "Test"]] as [string, string][],
  columns: ["Keyword", "Clicks", "Change"],
  rows: [["=HYPERLINK(\"x\")", 1234.5, -3], ["a, \"b\" & <c>", null, 0]],
};

test("CSV keeps real numbers and disarms formulas", () => {
  for (const text of ["=1+1", "+1", "-1", "@x", "\t=1", " =1"]) assert.ok(safeText(text).startsWith("'"), text);
  assert.equal(safeText("/blog/"), "/blog/");
  const lines = toCsv(sheet).split("\r\n");
  assert.equal(lines[0], "\uFEFFReport,Test");
  assert.equal(lines[3], `"'=HYPERLINK(""x"")",1234.5,-3`);
  assert.equal(lines[4], `"a, ""b"" & <c>",N/A,0`);
});

test("Excel files are valid ZIPs with typed numbers and no formulas", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const file = Buffer.from(toXlsx([sheet, sheet]));
  const parts = new Map<string, string>();
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50; ) {
    const [method, size, name] = [file.readUInt16LE(at + 8), file.readUInt32LE(at + 18), file.readUInt16LE(at + 26)];
    const data = file.subarray(at + 30 + name, at + 30 + name + size);
    assert.equal(crc32(data), file.readUInt32LE(at + 14));
    parts.set(file.toString("utf8", at + 30, at + 30 + name), (method ? inflateRawSync(data) : data).toString("utf8"));
    at += 30 + name + size;
  }
  const xml = parts.get("xl/worksheets/sheet1.xml")!;
  assert.ok(xml.includes("<v>1234.5</v>") && xml.includes("<v>-3</v>") && xml.includes("&amp; &lt;c&gt;"));
  assert.ok(!xml.includes("<f>"));
  assert.ok(xml.includes("'=HYPERLINK"));
  assert.deepEqual(sheetNames(["A/B", "a b", "x".repeat(40)]), ["A B", "a b 2", "x".repeat(31)]);
  assert.equal(fileName("Search Metrics", "Nov 1–30, 2026"), "acefone-search-metrics-nov-1-30-2026");
});

test("chart axes cover the data and lines break at gaps", () => {
  const ticks = axis([3, 97], true, true);
  assert.ok(ticks[0] === 0 && ticks.at(-1)! >= 97);
  assert.ok(axis([1, 2], true, true).every(Number.isInteger));
  assert.deepEqual(axis([null], true, true), [0, 1]);
  assert.ok(axis([0], true, true).at(-1)! > 0);
});

/** Points along each cubic segment of a path. */
function sample(path: string): [number, number][][] {
  return path.split("M").filter(Boolean).flatMap((run) => {
    const [first, ...rest] = run.split("C").map((part) => part.trim().split(/\s+/).map(Number));
    let from = first;
    return rest.map((c) => {
      const out = Array.from({ length: 21 }, (_, i): [number, number] => {
        const t = i / 20;
        const mix = (k: number) => (1 - t) ** 3 * from[k] + 3 * (1 - t) ** 2 * t * c[k] + 3 * (1 - t) * t ** 2 * c[k + 2] + t ** 3 * c[k + 4];
        return [mix(0), mix(1)];
      });
      from = [c[4], c[5]];
      return out;
    });
  });
}

test("curves pass through every value and never overshoot it", () => {
  const values = [192, 735, 807, 550, 315, 150, 88, 72, 72, 182, 0, 0, 230, 5];
  const segments = sample(smoothPath(values.map((v, i): Point => [i * 40, v])));
  assert.equal(segments.length, values.length - 1);
  segments.forEach((points, i) => {
    const [low, high] = [Math.min(values[i], values[i + 1]), Math.max(values[i], values[i + 1])];
    assert.ok(points.every(([, y]) => y >= low - 0.11 && y <= high + 0.11), `segment ${i}`);
    assert.ok(Math.abs(points[0][1] - values[i]) < 0.06 && Math.abs(points.at(-1)![1] - values[i + 1]) < 0.06);
  });
});

test("curves and fills break where data is missing", () => {
  const points: Point[] = [[0, 0], null, [2, 2], [3, 3], null, null, [6, 1], [7, 4], [8, 2]];
  assert.equal(smoothPath(points).split("M").length - 1, 3);
  assert.equal(areaPath(points, 10).split("Z").length - 1, 2, "a lone point has no area");
  assert.equal(smoothPath([null, null]), "");
});

test("the indexed scale puts each metric's average at 100 and flips position", () => {
  assert.deepEqual(indexed([50, 150, null, 100], false), [50, 150, null, 100]);
  assert.deepEqual(indexed([5, 15, null], true).map((v) => v && Math.round(v)), [200, 67, null]);
  assert.deepEqual(indexed([0, 0], false), [0, 0]);
  assert.deepEqual(indexed([null], false), [null]);
});

test("search insights are short facts without causes or advice", () => {
  const value = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });
  const days = trend({ start: "2026-11-01", end: "2026-11-30" }, ({ start }) => ({ clicks: Number(start.slice(8)) })).day;
  const input = {
    current: value(465, 9000, 9),
    previous: value(600, 10_000, 7),
    comparison: "October 2026",
    brand: { current: { branded: 200, other: 265 }, previous: { branded: 210, other: 390 } },
    days,
  };
  const list = searchInsights(input);
  assert.equal(list.length, 5);
  assert.deepEqual([list[0].title, list[0].tone], ["Search clicks fell 22.5%", "bad"]);
  assert.equal(list[0].detail, "600 in October 2026, 465 now.");
  assert.equal(list[1].title, "Acefone appeared in search 10.0% less often");
  assert.deepEqual([list[2].title, list[2].tone], ["Average Google position slipped from 7.00 to 9.00", "bad"]);
  assert.match(list[3].title, /All other searches changed most: -125 clicks/);
  assert.doesNotMatch(list.map((i) => i.title + i.detail).join(" "), /because|should|review|recommend/i);
  assert.equal(searchInsights({ ...input, previous: null, comparison: null }).length, 2);
});

test("gain and loss follow direction, skip missing values and put the most important keywords first", () => {
  const fact = (name: string, now: number | null, old: number | null, impressions = 50): KeywordFact => ({
    name,
    now: { clicks: 0, impressions: now === null ? null : impressions, ctr: 0, position: now },
    old: { clicks: 0, impressions: old === null ? null : impressions, ctr: 0, position: old },
    movement: positionMovement(now, old),
    gain: now === null || old === null ? null : old - now,
  });
  const facts = [fact("small", 5, 8), fact("big", 5, 20), fact("noisy", 1, 90, 2), fact("worse", 9, 4), fact("new", 3, null), fact("gone", null, 3)];
  assert.deepEqual(moved(facts, "improved").map((k) => k.name), ["big", "small", "noisy"]);
  assert.deepEqual(moved(facts, "declined").map((k) => k.name), ["worse"]);
  const total = { clicks: 1, impressions: 9, ctr: 0, position: 6 };
  assert.match(keywordInsights(facts, total, { ...total, position: 9 }, "October 2026")[0].detail, /3 improved and 1 slipped/);

  const { gain, loss } = movers([
    { name: "/a", now: 10, before: 4 },
    { name: "/b", now: 40, before: 10 },
    { name: "/c", now: 0, before: 7 },
    { name: "/d", now: 5, before: 5 },
    { name: "/e", now: 5, before: null },
    { name: "/f", now: 3, before: 0 },
  ]);
  assert.deepEqual(gain.map((r) => [r.name, r.change, r.percent]), [["/b", 30, 3], ["/a", 6, 1.5], ["/f", 3, null]]);
  assert.deepEqual(loss.map((r) => [r.name, r.change]), [["/c", -7]]);
  assert.deepEqual(changeInsight("Visits", 5, null, "October 2026"), []);
});

test("page addresses become readable names", () => {
  assert.equal(pageName("/"), "Home page");
  assert.equal(pageName("https://www.acefone.com/"), "Home page");
  assert.equal(pageName("/products/ai-voice-bot/"), "AI voice bot");
  assert.equal(pageName("https://www.acefone.com/blog/what-is-ivr/?x=1"), "What is IVR");
  assert.equal(pageName("(not set)"), "Landing page not recorded");
});

test("navigation shows only enabled groups, and switched-off features can come back", () => {
  assert.deepEqual(FEATURES, { reports: false, settings: false, exports: false, chatgpt: false });
  assert.deepEqual(NAV.map((g) => g.title), ["Keywords", "Traffic", "LLM & Visibility"]);
  assert.deepEqual(NAV.flatMap((g) => g.items.map((i) => i.title)), [
    ...["Targeted Keywords", "Cloud Telephony", "AI Voice Agent", "Dialer", "Contact Center"],
    ...["Search Metrics", "Organic Traffic", "Direct Traffic", "Selected Pages"],
    "AI Search Traffic",
  ]);
  const everything = navFor({ reports: true, settings: true, exports: true, chatgpt: true });
  assert.deepEqual(everything.map((g) => g.title), ["Keywords", "Traffic", "LLM & Visibility", "Reports", "Data & Automation Settings"]);
  assert.equal(everything.flatMap((g) => g.items).length, 13);
});

test("switched-off addresses redirect and other hosts are refused", async () => {
  for (const path of ["/reports", "/reports/weekly", "/reports/monthly", "/settings", "/settings/x", "/visibility/chatgpt"]) {
    assert.ok(isDisabledRoute(path), path);
    const answer = await proxy(new NextRequest(`http://localhost:3100${path}`, { headers: { host: "localhost:3100" } }));
    assert.equal(answer.headers.get("location"), `http://localhost:3100${LANDING}`);
  }
  assert.ok(!isDisabledRoute(LANDING) && !isDisabledRoute("/reports-guide"));
  assert.ok(!isDisabledRoute("/settings", { reports: false, settings: true, exports: false, chatgpt: false }));
  assert.equal((await proxy(new NextRequest(`http://localhost:3100${LANDING}`, { headers: { host: "evil.example" } }))).status, 403);
});
