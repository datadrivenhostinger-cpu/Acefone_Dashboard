import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import Module from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { analyticsdata_v1beta } from "@googleapis/analyticsdata";
import { GEOGRAPHY_KEYS } from "../src/lib/client-metrics";
import { type ExactDefinition, ExactPeriods, implausible, isSettled, keyOf, type PeriodStore, readReport, RetrievalError, type RunReports, type Saved, unitsFor } from "../src/lib/custom-periods/core";
import { clientGa4Plan } from "../src/lib/pipeline/client";
import { ga4Request } from "../src/lib/pipeline/fetch";

const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const original = loader._load;
loader._load = (name, ...rest) => (name === "server-only" ? {} : original(name, ...rest));

type Request = analyticsdata_v1beta.Schema$RunReportRequest;
type Report = analyticsdata_v1beta.Schema$RunReportResponse;
const PAGES = ["/", "/apps/"];
const NOW = Date.parse("2026-12-31T06:00:00Z");
const NOV = { start: "2026-11-24", end: "2026-12-23" };
const BEFORE = { start: "2026-10-25", end: "2026-11-23" };
const RECENT = { start: "2026-12-10", end: "2026-12-26" };

/** Answers any report with 100 people in the first row of each range, plus a row for the last country. */
const answer = (request: Request, value = 100): Report => {
  const names = request.dateRanges!.map((d) => d.name!);
  const dims = request.dimensions!.map((d) => d.name);
  const first: Record<string, string> = { country: "India", firstUserPrimaryChannelGroup: "Direct", firstUserSourceMedium: "chatgpt.com / referral", landingPage: "/apps" };
  const rows = names.map((name, i) => ({ dimensionValues: [...dims.map((d) => ({ value: first[d!] })), ...(names.length > 1 ? [{ value: name }] : [])], metricValues: [{ value: String(value + i) }] }));
  return { rows, rowCount: 1, metadata: {} }; // As GA4 does: one row, whatever the number of date ranges.
};
const memoryStore = () => {
  const files = new Map<string, Saved>();
  const store: PeriodStore = { get: async (key) => files.get(key) ?? null, put: async (saved) => void files.set(saved.key, saved) };
  return { files, store };
};
function setup(run?: RunReports, store = memoryStore()) {
  const calls: Request[][] = [];
  const clock = { now: NOW };
  const make = () =>
    new ExactPeriods({
      property: () => "properties/1",
      pages: PAGES,
      store: store.store,
      now: () => clock.now,
      run: async (requests, label) => {
        calls.push(requests);
        await new Promise((r) => setTimeout(r, 5));
        return run ? run(requests, label) : requests.map((r) => answer(r));
      },
    });
  return { calls, clock, store, make, periods: make() };
}
const ai = (periods = [NOV]) => unitsFor(PAGES, "ai_users", GEOGRAPHY_KEYS, periods);

test("requests use the pipeline's own filters, dimensions and metric for every definition", async () => {
  const plan = clientGa4Plan({ start: "2026-09-01", end: "2026-12-27" }, "2026-09-01", PAGES).filter((p) => p.collected === "windows");
  for (const definition of ["acquisition_users", "organic_section_users", "ai_users", "selected_page_users"] as ExactDefinition[]) {
    const units = unitsFor(PAGES, definition, GEOGRAPHY_KEYS, [NOV]);
    assert.ok(units.length > 0);
    for (const unit of units) {
      const known = plan.find((p) => p.family.id === unit.family.id && p.part.id === unit.part.id)!;
      const asked = ga4Request({ ...known.job, windows: [NOV] });
      const { periods, calls } = setup();
      await periods.retrieve([unit], "v1");
      assert.deepEqual({ ...calls[0][0], dateRanges: null }, { ...asked, dateRanges: null });
    }
  }
});

test("unknown metrics are refused", () => {
  for (const bad of ["gsc_clicks", "organic_landing_users", "sessions", "toString"]) assert.throws(() => unitsFor(PAGES, bad as ExactDefinition, GEOGRAPHY_KEYS, [NOV]), /cannot be requested/);
});

test("four AI platforms, five countries and both periods take one request", async () => {
  const { periods, calls } = setup();
  const { found, problem } = await periods.retrieve(ai([NOV, BEFORE]), "v1");
  assert.equal(problem, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 3);
  assert.deepEqual([...new Set(found.flatMap((f) => f.values.map(([g]) => g)))].sort(), [...GEOGRAPHY_KEYS].sort());
  const value = (s: { start: string }, g: string, item: string) => found.find((f) => f.start === s.start && f.values.some((v) => v[0] === g))!.values.find((v) => v[0] === g && v[1] === item)![2];
  assert.deepEqual([value(NOV, "india", "ChatGPT"), value(BEFORE, "india", "ChatGPT")], [100, 101], "each period keeps its own value");
  assert.equal(value(NOV, "india", "Claude"), 0, "a complete report without a row is a confirmed zero");
});

test("one organic view, with its section and comparison, takes one request", async () => {
  const { periods, calls } = setup();
  await periods.retrieve([...unitsFor(PAGES, "acquisition_users", ["india"], [NOV, BEFORE]), ...unitsFor(PAGES, "organic_section_users", ["india"], [NOV, BEFORE])], "v1");
  assert.deepEqual(calls.map((c) => c.length), [5]);
});

test("a period is asked for once: then memory, then the saved file after a restart", async () => {
  const { periods, calls, make } = setup();
  await periods.retrieve(ai(), "v1");
  assert.equal((await periods.known(ai(), "v1")).missing.length, 0);
  assert.deepEqual([periods.stats.memory, periods.stats.saved], [3, 0]);
  const restarted = make();
  assert.equal((await restarted.known(ai(), "v2")).missing.length, 0, "a settled period outlives a new snapshot");
  assert.deepEqual([restarted.stats.memory, restarted.stats.saved], [0, 3]);
  assert.equal(calls.length, 1);
});

test("the same period asked for at the same moment is requested once", async () => {
  const { periods, calls } = setup();
  const all = await Promise.all([periods.retrieve(ai(), "v1"), periods.retrieve(ai(), "v1"), periods.retrieve(ai([NOV, BEFORE]), "v1")]);
  assert.ok(all.every((r) => r.problem === null));
  assert.deepEqual(calls.map((c) => c[0].dateRanges!.map((d) => d.startDate)), [[NOV.start], [BEFORE.start]]);
});

test("keys separate property, dates, country, metric and filters, and recent data by snapshot", () => {
  const units = (["acquisition_users", "organic_section_users", "ai_users", "selected_page_users"] as ExactDefinition[]).flatMap((d) => unitsFor(PAGES, d, GEOGRAPHY_KEYS, [NOV, BEFORE]));
  assert.equal(new Set(units.map((u) => keyOf("properties/1", u, "v1", NOW))).size, units.length);
  const [unit] = ai();
  assert.notEqual(keyOf("properties/1", unit, "v1", NOW), keyOf("properties/2", unit, "v1", NOW));
  assert.notEqual(keyOf("properties/1", unit, "v1", NOW), keyOf("properties/1", { ...unit, family: { ...unit.family, filters: [] } }, "v1", NOW));
  assert.equal(keyOf("properties/1", unit, "v1", NOW), keyOf("properties/1", unit, "v2", NOW));
  const [recent] = ai([RECENT]);
  assert.notEqual(keyOf("properties/1", recent, "v1", NOW), keyOf("properties/1", recent, "v2", NOW));
  assert.notEqual(keyOf("properties/1", recent, "v1", NOW), keyOf("properties/1", recent, "v1", NOW + 10 * 86_400_000), "asked for once more after it settles");
  assert.deepEqual([isSettled("2026-12-23", NOW), isSettled("2026-12-24", NOW)], [true, false]);
});

test("recent periods expire after 12 hours, and the last good result covers an outage", async () => {
  let down = false;
  const { periods, calls, clock } = setup(async (requests) => {
    if (down) throw new RetrievalError("network", "down");
    return requests.map((r) => answer(r));
  });
  await periods.retrieve(ai([RECENT]), "v1");
  clock.now += 11 * 3_600_000;
  assert.equal((await periods.known(ai([RECENT]), "v1")).missing.length, 0);
  clock.now += 2 * 3_600_000;
  assert.equal((await periods.known(ai([RECENT]), "v1")).missing.length, 3);
  down = true;
  const late = await periods.retrieve(ai([RECENT]), "v1");
  assert.deepEqual([late.problem, late.found.length, late.olderThan], [null, 3, new Date(NOW).toISOString()]);
  assert.equal(calls.length, 2);
});

test("failures are named, never saved or shown as zero, and pause further requests", async () => {
  for (const problem of ["signin", "quota", "network"] as const) {
    const { periods, calls, store, clock } = setup(async () => {
      throw new RetrievalError(problem, "no");
    });
    const first = await periods.retrieve(ai(), "v1");
    assert.deepEqual([first.problem, first.found.length, store.files.size], [problem, 0, 0]);
    assert.equal((await periods.retrieve(ai([BEFORE]), "v1")).problem, problem);
    assert.equal(calls.length, 1, "Google is left alone for a while");
    clock.now += 11 * 60_000;
    await periods.retrieve(ai(), "v1");
    assert.equal(calls.length, 2, "and asked again later");
  }
});

test("a doubtful report is refused, without holding up other dates", async () => {
  const [unit] = ai();
  const good = answer(ga4Request({ id: "x", grain: "none", start: NOV.start, end: NOV.end, dimensions: ["country", "firstUserSourceMedium"], metric: "totalUsers", filters: [], windows: [NOV] }));
  assert.equal(readReport([unit], good, PAGES)[0].length, 15);
  const bad: Report[] = [
    { ...good, metadata: { samplingMetadatas: [{}] } },
    { ...good, metadata: { subjectToThresholding: true } },
    { ...good, metadata: { dataLossFromOtherRow: true } },
    { ...good, rowCount: 9 },
    { ...good, rowCount: 0 },
    { ...good, rows: [{ ...good.rows![0], metricValues: [{ value: "1.5" }] }] },
    { ...good, rows: [{ ...good.rows![0], dimensionValues: [{ value: "France" }, { value: "chatgpt.com / referral" }] }] },
    { ...good, rows: [{ ...good.rows![0], dimensionValues: [{ value: "India" }, { value: "bing / organic" }] }] },
  ];
  for (const report of bad) assert.throws(() => readReport([unit], report, PAGES), RetrievalError);

  const { periods, calls, store } = setup(async (requests) => requests.map((r) => ({ ...answer(r), ...(r.dateRanges![0].startDate === NOV.start ? { rowCount: 99 } : {}) })));
  assert.equal((await periods.retrieve(ai(), "v1")).problem, "rejected");
  assert.equal((await periods.retrieve(ai(), "v1")).problem, "rejected");
  assert.deepEqual([calls.length, store.files.size], [1, 0]);
  assert.equal((await periods.retrieve(ai([BEFORE]), "v1")).problem, null);
  await new Promise((r) => setTimeout(r, 10)); // A stray rejection would fail this test.
});

test("a total must fit the stored days", () => {
  const day = (_: string, __: string, date: string) => (date === "2026-12-01" ? 200 : 50);
  const dates = { start: "2026-12-01", end: "2026-12-10" };
  assert.equal(implausible([["india", "direct", 500]], dates, day), null);
  assert.match(implausible([["india", "direct", 150]], dates, day)!, /below its busiest day/);
  assert.match(implausible([["india", "direct", 900]], dates, day)!, /above all its days/);
  assert.equal(implausible([["india", "direct", 900]], dates, () => null), null, "days without data prove nothing");
});

test("saved files are complete, ignore damage and odd names, and hold no secrets", async () => {
  const { fileStore, googleReports } = await import("../src/lib/custom-periods/adapters");
  const dir = mkdtempSync(path.join(tmpdir(), "periods-"));
  try {
    const store = fileStore(dir);
    const { periods } = setup(undefined, { files: new Map(), store });
    const { found } = await periods.retrieve(ai(), "v1");
    assert.equal(readdirSync(dir).filter((n) => n.endsWith(".tmp")).length, 0);
    assert.deepEqual(await store.get(found[0].key), found[0]);
    assert.doesNotMatch(readFileSync(path.join(dir, `${found[0].key}.json`), "utf8"), /properties|token|secret|Bearer/i);
    writeFileSync(path.join(dir, `${found[0].key}.json`), "{half");
    assert.equal(await store.get(found[0].key), null);
    assert.equal(await store.get("../../credentials/oauth-client"), null);
  } finally {
    rmSync(dir, { recursive: true });
  }
  await assert.rejects(googleReports([], "x"), /Tests never contact Google/);
});

test("only the server-side adapter reaches Google, and no page or browser file does", () => {
  const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join("src", f));
  const users = files.filter((f) => /batchRunReports|getAuthorizedClient\(\)/.test(readFileSync(f, "utf8"))).map((f) => f.replaceAll("\\", "/"));
  assert.deepEqual(users.sort(), ["src/lib/custom-periods/adapters.ts", "src/lib/google/oauth.ts", "src/lib/pipeline/fetch.ts"].sort());
  assert.match(readFileSync("src/lib/custom-periods/adapters.ts", "utf8"), /^import "server-only"/);
  assert.ok(existsSync(".gitignore") && /^data\/$/m.test(readFileSync(".gitignore", "utf8")), "saved results stay out of git");
});
