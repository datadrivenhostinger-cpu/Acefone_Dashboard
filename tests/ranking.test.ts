import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import Module from "node:module";
import { test } from "node:test";
import { searchRows, sortRows } from "../src/components/data-table";
import { GscSeries, PageSeries } from "../src/lib/dashboard/calc";
import { formatValue } from "../src/lib/dashboard/format";
import { rankingInsights } from "../src/lib/dashboard/insights";
import { LruCache } from "../src/lib/dashboard/lru";
import { KEYWORD_LISTS, type KeywordSlug } from "../src/lib/keyword-lists";
import { latestWindow, trackerWindows, weekEarlier } from "../src/lib/main-page";
import { type DaysIndex, daysFile, derivedFiles, figuresFor, type WindowsIndex, windowsFile } from "../src/lib/pipeline/derived";
import type { Manifest, SnapshotTable } from "../src/lib/pipeline/snapshot";
import { countGroups, groupTone, GROUP_IDS, inGroup, type Rank, rankOf, SEPARATE_GROUPS, TREND_GROUPS } from "../src/lib/ranking";
import type { TrackedKeyword } from "../src/lib/references";

// The data layer runs here without a Next.js server, so the two request-only modules are replaced.
const STUBS: Record<string, unknown> = { "server-only": {}, "next/server": { connection: async () => {} } };
const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const original = loader._load;
loader._load = (name, ...rest) => (Object.hasOwn(STUBS, name) ? STUBS[name] : original(name, ...rest));

test("positions fall into the right group at every edge, after rounding", () => {
  const edges: [number, Rank][] = [
    [1, "p1"], [1.49, "p1"], [1.5, "p2_3"], [3.49, "p2_3"], [3.5, "p4_10"], [10.49, "p4_10"], [10.5, "pg2_3"],
    [30.49, "pg2_3"], [30.5, "pg4_10"], [100.49, "pg4_10"], [100.5, "outside"], [101, "outside"], [240, "outside"],
  ];
  for (const [position, rank] of edges) {
    assert.equal(rankOf(position, true), rank, String(position));
    // The number on screen and the group always agree.
    assert.equal(rankOf(Number(formatValue(position, "rank")), true), rank, `shown ${position}`);
  }
});

test("a missing ranking is Not Ranking only when the data is complete, and never becomes 101", () => {
  assert.equal(rankOf(null, true), "none");
  assert.equal(rankOf(null, false), "unavailable");
  assert.equal(rankOf(5, false), "p4_10", "an observed position stays observed");
  const counts = countGroups(["none", "outside", "unavailable", "p1"]);
  assert.deepEqual([counts.notRanking, counts.total, counts.page1], [2, 4, 1]);
  assert.equal(formatValue(null, "rank"), "N/A");
});

test("Page 1 is its three groups, and the separate groups hold every keyword once", () => {
  const ranks = Array.from({ length: 130 }, (_, i) => rankOf(i < 125 ? i + 1 : null, true));
  const c = countGroups(ranks);
  assert.equal(c.position1 + c.position2to3 + c.position4to10, c.page1);
  assert.equal(SEPARATE_GROUPS.reduce((a, id) => a + c[id], 0), c.total);
  for (const rank of ranks) assert.equal(SEPARATE_GROUPS.filter((id) => inGroup(id, rank)).length, 1);
  assert.ok(!(TREND_GROUPS as string[]).includes("total"));
});

test("a middle group is coloured only when every move points the same way", () => {
  const pair = (old: Rank, now: Rank) => ({ old, now });
  assert.equal(groupTone("page1", [pair("pg2_3", "p4_10")]), "good");
  assert.equal(groupTone("position1", [pair("p1", "p2_3")]), "bad");
  assert.equal(groupTone("notRanking", [pair("pg4_10", "none")]), "bad");
  assert.equal(groupTone("notRanking", [pair("outside", "pg4_10")]), "good");
  assert.equal(groupTone("page2to3", [pair("p4_10", "pg2_3")]), "bad", "grew because a keyword fell into it");
  assert.equal(groupTone("page2to3", [pair("none", "pg2_3")]), "good", "grew because a keyword climbed into it");
  assert.equal(groupTone("page2to3", [pair("p4_10", "pg2_3"), pair("none", "pg2_3")]), "neutral");
  assert.equal(groupTone("page2to3", [pair("unavailable", "pg2_3")]), "neutral");
  assert.equal(groupTone("total", [pair("none", "p1")]), "neutral");
});

test("the cache is bounded, isolates keys, forgets failures and drops old versions", async () => {
  const cache = new LruCache<unknown>(2);
  let made = 0;
  const make = (v: unknown) => () => (made++, v);
  assert.equal(cache.get('v1|["dialer","2026-12-01"]', make("a")), "a");
  assert.equal(cache.get('v1|["dialer","2026-12-02"]', make("b")), "b");
  assert.equal(cache.get('v1|["dialer","2026-12-01"]', make("x")), "a");
  cache.get('v1|["contact-center","2026-12-01"]', make("c"));
  assert.deepEqual([cache.size, made, cache.stats], [2, 3, { hits: 1, misses: 3, evictions: 1 }]);
  assert.equal(cache.get('v1|["dialer","2026-12-01"]', make("x")), "a", "the least recently used entry left first");
  cache.keepOnly("v2");
  assert.equal(cache.size, 0);
  await assert.rejects(cache.get("v2|f", () => Promise.reject(new Error("read"))) as Promise<unknown>);
  assert.equal(await cache.get("v2|f", () => Promise.resolve("ok")), "ok");
});

const cells = [["a", 5, 8, 3], ["b", null, 4, null], ["c", 1, 1, 0], ["d", 40, 20, -20]];
test("drawer lists sort by every column and keep missing positions last", () => {
  const names = (column: number, descending: boolean) => sortRows(cells, column, descending).map((r) => r[0]).join("");
  assert.equal(names(0, false), "abcd");
  assert.equal(names(1, false), "cadb");
  assert.equal(names(1, true), "dacb");
  assert.equal(names(2, false), "cbad");
  assert.equal(names(3, true), "acdb");
});

test("a gap in the source leaves a window without counts instead of false Not Ranking", () => {
  const table = (name: string): SnapshotTable =>
    name === "keyword_daily"
      ? { columns: ["date", "geography", "keyword", "clicks", "impressions", "position"], rows: [["2026-12-08", "india", "a", 1, 10, 2], ["2026-12-16", "india", "a", 1, 10, 2]] }
      : { columns: [], rows: [] };
  const keywords = ["a", "b"].map((key) => ({ key, originals: [key], lists: ["Targeted Keywords"] }));
  const build = (missing: string[]) => derivedFiles({ table, keywords, range: { start: "2026-12-03", end: "2026-12-16" }, missing }).get(windowsFile("targeted"))!() as WindowsIndex;
  assert.deepEqual(build([]).counts.map((c) => [c!.position2to3, c!.notRanking, c!.total]), [[1, 1, 2], [1, 1, 2]]);
  assert.deepEqual(build(["2026-12-10"]).counts.map((c) => c === null), [false, true]);
});

const manifest = existsSync("snapshots/manifest.json") ? (JSON.parse(readFileSync("snapshots/manifest.json", "utf8")) as Manifest) : null;
const data = { skip: manifest ? false : "needs a built snapshot" };
const table = <T = SnapshotTable>(name: string) => JSON.parse(readFileSync(`snapshots/${manifest!.version}/${name}.json`, "utf8")) as T;
const SLUGS = Object.keys(KEYWORD_LISTS) as KeywordSlug[];
const layer = () => import("../src/lib/dashboard/data");

test("index lookups equal the full tables for every category, in reporting windows and other dates", data, async () => {
  const { loadKeywordView } = await layer();
  const [own, pages, { keywords }] = [new GscSeries(table("keyword_daily"), (r) => [String(r.keyword)]), new PageSeries(table("keyword_page_daily")), table<{ keywords: TrackedKeyword[] }>("lists")];
  for (const slug of SLUGS) {
    const window = latestWindow(slug === "targeted" ? "week_thu_wed" : "rolling_30", manifest!.range.gsc.end);
    for (const [now, old] of [[window, weekEarlier(window)], [{ start: "2026-03-03", end: "2026-04-10" }, { start: "2026-01-23", end: "2026-03-02" }]]) {
      const { rows, cards } = await loadKeywordView(slug, now, old);
      const at = (key: string, w: typeof now) => (slug === "targeted" ? own.total(key, w).position : (pages.main(key, w)?.position ?? null));
      assert.equal(rows.length, keywords.filter((k) => k.lists.includes(KEYWORD_LISTS[slug])).length);
      for (const r of rows) assert.deepEqual([r.now, r.old], [at(r.name, now), at(r.name, old)], `${slug} ${r.name}`);
      const shown = rows.map((r) => own.total(r.name, now).impressions ?? -1);
      assert.ok(shown.every((v, i) => i === 0 || v <= shown[i - 1]), "ordered by current impressions");
      assert.doesNotMatch(JSON.stringify(rows), /impressions|clicks|ctr/);
      // Every card counts exactly the keywords its drawer lists, now and before.
      for (const card of cards) {
        assert.equal(card.now, rows.filter((r) => inGroup(card.id, r.ranks[0])).length);
        assert.equal(card.old, rows.filter((r) => inGroup(card.id, r.ranks[1]!)).length);
      }
      const by = Object.fromEntries(cards.map((c) => [c.id, c.now]));
      assert.deepEqual(cards.map((c) => c.id), GROUP_IDS);
      assert.equal(by.position1 + by.position2to3 + by.position4to10, by.page1);
      assert.equal(by.page1 + by.page2to3 + by.page4to10 + by.notRanking, by.total);
    }
  }
});

test("the chart's last report equals the cards, and stored files equal a fresh build", data, async () => {
  const { loadKeywordView, loadRankingHistory } = await layer();
  const built = derivedFiles({ table, keywords: table<{ keywords: TrackedKeyword[] }>("lists").keywords, range: manifest!.range.gsc, missing: manifest!.missingDates.gsc });
  for (const slug of SLUGS) {
    const history = await loadRankingHistory(slug);
    const last = history.at(-1)!;
    const { cards } = await loadKeywordView(slug, last.window, weekEarlier(last.window));
    assert.deepEqual(Object.fromEntries(cards.map((c) => [c.id, c.now])), last.counts);
    assert.deepEqual(Object.fromEntries(cards.map((c) => [c.id, c.old])), history.at(-2)!.counts);
    assert.equal(history.length, trackerWindows(slug === "targeted" ? "week_thu_wed" : "rolling_30", manifest!.range.gsc).length);
    for (const file of [windowsFile(slug), daysFile(slug)]) if (manifest!.files.includes(file)) assert.deepEqual(table(file.replace(".json", "")), JSON.parse(JSON.stringify(built.get(file)!())), file);
  }
  // A stored window and the same dates worked out from days must agree.
  const days = built.get(daysFile("dialer"))!() as DaysIndex;
  const windows = built.get(windowsFile("dialer"))!() as WindowsIndex;
  assert.deepEqual(figuresFor(days, "dialer", windows.windows[20]).map((f) => f.position), windows.figures[20].map((f) => f[0]));
});

test("partial dates never confirm Not Ranking, and categories and dates never share a cached result", data, async () => {
  const { loadKeywordView } = await layer();
  const dates = { start: "2026-12-26", end: "2026-12-28" };
  const [whole, partial] = [await loadKeywordView("contact-center", dates, null), await loadKeywordView("contact-center", dates, null, true)];
  const count = (v: typeof whole, id: string) => v.cards.find((c) => c.id === id)!.now;
  assert.equal(whole.unavailable, 0);
  assert.ok(partial.unavailable > 0);
  assert.equal(count(partial, "notRanking") + partial.unavailable, count(whole, "notRanking"));
  assert.ok(whole.cards.every((c) => c.old === null && c.tone === "neutral"));
  assert.notEqual(count(whole, "total"), count(await loadKeywordView("dialer", dates, null), "total"));
  assert.equal(await loadKeywordView("contact-center", { ...dates }, null), whole, "the same selection is reused");
});

test("the list action refuses unknown lists and dates, and asks for a reload after a new snapshot", data, async () => {
  const { loadKeywordRows } = await import("../src/app/actions");
  const request = { version: manifest!.version, slug: "dialer" as KeywordSlug, current: { start: "2026-12-01", end: "2026-12-07" }, previous: null, partial: false };
  assert.equal((await loadKeywordRows(request))!.length, 67);
  assert.equal(await loadKeywordRows({ ...request, version: "0".repeat(16) }), null);
  for (const bad of [{ slug: "toString" }, { slug: "../lists" }, { current: { start: "2026-12-07", end: "2026-12-01" } }, { current: { start: "2020-01-01", end: "2026-12-01" } }, { current: { start: "x", end: "y" } }]) {
    await assert.rejects(loadKeywordRows({ ...request, ...bad } as typeof request), /Unknown keyword list or dates/);
  }
});

test("What changed speaks about rankings only", data, async () => {
  const { loadKeywordView } = await layer();
  const window = latestWindow("rolling_30", manifest!.range.gsc.end);
  const { facts, rows, cards } = await loadKeywordView("contact-center", window, weekEarlier(window));
  const text = JSON.stringify(rankingInsights(facts, rows, cards, "the week before", true));
  assert.match(text, /Page 1 keywords/);
  assert.match(text, /Not Ranking/);
  assert.doesNotMatch(text, /click|impression|CTR|average of every/i);
  assert.deepEqual(rankingInsights(facts, rows, cards, null, true), []);
});

test("drawer search ignores case and spaces around the text, and matches keywords only", () => {
  const rows = [["cloud contact center", 11, 12, 1], ["IVR software", 4, null, null], ["dialer 11", 30, 28, -2]];
  assert.deepEqual(searchRows(rows, "  ivr ").map((r) => r[0]), ["IVR software"]);
  assert.deepEqual(searchRows(rows, "11").map((r) => r[0]), ["dialer 11"]);
  assert.equal(searchRows(rows, " "), rows);
  assert.equal(searchRows(rows, "nothing").length, 0);
});

test("the drawer is loaded separately from the page", () => {
  const source = (name: string) => readFileSync(`src/components/keywords/${name}.tsx`, "utf8");
  assert.match(source("ranking-grid"), /import\("\.\/ranking-drawer"\)/);
  assert.doesNotMatch(source("ranking-grid"), /from "\.\/(ranking-drawer|keyword-table|lazy-rows)"/);
});
