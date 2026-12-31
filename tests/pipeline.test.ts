import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { aggregateGsc, change, positionImprovement, ratio } from "../src/lib/metrics";
import { ga4PeriodStart, periodsIn } from "../src/lib/periods";
import { type Cell, header, mergeRows, schemaErrors } from "../src/lib/pipeline/datasets";
import { rankRows } from "../src/lib/pipeline/fetch";
import { ga4Jobs, gscJobs, splitJob } from "../src/lib/pipeline/jobs";
import { backoffMs, isRetryable } from "../src/lib/pipeline/retry";
import { loadCheckpoint, saveCheckpoint } from "../src/lib/pipeline/store";
import { isBranded, keywordPatterns, platformOf } from "../src/lib/rules";

test("weeks run Monday to Sunday and cut-off periods are partial", () => {
  const weeks = periodsIn("week", "2025-09-29", "2025-10-13");
  assert.deepEqual(weeks.map((w) => [w.start, w.end, w.status]), [
    ["2025-09-29", "2025-10-05", "complete"],
    ["2025-10-06", "2025-10-12", "complete"],
    ["2025-10-13", "2025-10-19", "partial"],
  ]);
  const months = periodsIn("month", "2025-09-29", "2025-12-15");
  assert.deepEqual(months.map((m) => [m.start, m.dataEnd, m.status]), [
    ["2025-10-01", "2025-10-31", "complete"],
    ["2025-11-01", "2025-11-30", "complete"],
    ["2025-12-01", "2025-12-15", "partial"],
  ]);
});

test("GA4 ISO weeks map to their Monday, across year ends", () => {
  assert.equal(ga4PeriodStart("week", "202540"), "2025-09-29");
  assert.equal(ga4PeriodStart("week", "202601"), "2025-12-29");
  assert.equal(ga4PeriodStart("week", "202653"), "2026-12-28");
  assert.equal(ga4PeriodStart("month", "202602"), "2026-02-01");
  assert.throws(() => ga4PeriodStart("week", "(other)"));
});

test("position is weighted, CTR uses totals, and nothing is invented", () => {
  const sum = aggregateGsc([
    { clicks: 1, impressions: 10, position: 2 },
    { clicks: 0, impressions: 90, position: 12 },
  ]);
  assert.deepEqual(sum, { clicks: 1, impressions: 100, ctr: 0.01, position: 11 });
  assert.deepEqual(aggregateGsc([]), { clicks: null, impressions: null, ctr: null, position: null });
  assert.equal(aggregateGsc([{ clicks: 1, impressions: 5, position: null }]).position, null);
  assert.equal(ratio(3, 0), null);
  assert.deepEqual(change(5, 0), { absolute: 5, percent: null });
  assert.deepEqual(change(null, 4), { absolute: null, percent: null });
  assert.equal(positionImprovement(4, 10), 6);
});

test("brand, AI and keyword rules", () => {
  for (const q of ["Acefone login", "ace phone", "acephone", "servetel ivr", "acfone"]) assert.ok(isBranded(q), q);
  for (const q of ["cloud telephony", "call center phone"]) assert.ok(!isBranded(q), q);
  assert.equal(platformOf("chatgpt.com"), "ChatGPT");
  assert.equal(platformOf("gemini.google.com"), "Gemini");
  assert.equal(platformOf("perplexity"), "Perplexity");
  assert.equal(platformOf("copilot.microsoft.com"), "Copilot");
  for (const s of ["acefone-voice-redesign.content593954.chatgpt.site", "app.linkee.ai", "evergpt.ai.foundever.com", "google"]) {
    assert.equal(platformOf(s), null, s);
  }
  const patterns = keywordPatterns(["c++ dialer", "b", "a".repeat(20)], 25);
  assert.equal(patterns.length, 2);
  assert.ok(new RegExp(patterns[0]).test("c++ dialer"));
  assert.ok(!new RegExp(patterns[0]).test("best c++ dialer"));
});

test("extraction starts with the oldest dates and covers every day once", () => {
  const jobs = gscJobs("2025-09-29", "2026-12-28", ["a", "b"]).filter((j) => j.id.includes("keywords"));
  assert.equal(jobs[0].start, "2025-09-29");
  assert.equal(jobs.at(-1)!.end, "2026-12-28");
  jobs.slice(1).forEach((job, i) => assert.equal(Date.parse(job.start) - Date.parse(jobs[i].end), 86_400_000));
});

test("sampled reports split without cutting a week or month", () => {
  const jobs = ga4Jobs("2025-09-29", "2026-12-27", ["/apps/"]);
  const [a, b] = splitJob(jobs.find((j) => j.id === "ga4/total-week")!)!;
  assert.equal(new Date(b.start).getUTCDay(), 1);
  assert.equal(Date.parse(b.start) - Date.parse(a.end), 86_400_000);
  assert.ok(splitJob(jobs.find((j) => j.id === "ga4/total-month")!)![1].start.endsWith("-01"));
});

test("monthly top rows break ties the same way every time", () => {
  const row = (key: string, clicks: number, impressions: number) => ({ keys: [key], clicks, impressions, position: 1 });
  const rows = [row("c", 0, 5), row("b", 0, 9), row("a", 0, 5), row("d", 2, 2)];
  assert.deepEqual(rankRows(rows, 3).map((r) => r.keys[0]), ["d", "b", "a"]);
});

test("only temporary failures are retried, and waits are bounded", () => {
  const http = (status: number, data?: unknown) => ({ message: "x", response: { status, data } });
  assert.ok(isRetryable(http(429)));
  assert.ok(isRetryable(http(503)));
  assert.ok(isRetryable({ message: "socket hang up", code: "ECONNRESET" }));
  assert.ok(!isRetryable(http(400)));
  assert.ok(!isRetryable(http(401)));
  assert.ok(!isRetryable(http(403)));
  assert.ok(!isRetryable(new TypeError("x is not a function")));
  assert.ok(backoffMs(30, 1) <= 60_000);
});

test("a checkpoint is reused only for the same request", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "acefone-cp-"));
  try {
    saveCheckpoint("gsc/x", { start: "a" }, [1], dir);
    assert.deepEqual(loadCheckpoint("gsc/x", { start: "a" }, dir)?.result, [1]);
    assert.equal(loadCheckpoint("gsc/x", { start: "b" }, dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const day = (date: string, sessions: Cell, segment = "total"): Cell[] => [date, "worldwide", segment, sessions];

test("republishing replaces covered dates and keeps older history", () => {
  const merged = mergeRows("ga4_channel_daily", [day("2025-01-01", 1), day("2025-01-02", 2)], [day("2025-01-02", 9), day("2025-01-03", 3)]);
  assert.deepEqual(merged.map((r) => [r[0], r[3]]), [["2025-01-01", 1], ["2025-01-02", 9], ["2025-01-03", 3]]);
  assert.deepEqual(mergeRows("ga4_channel_daily", merged, merged), merged);
});

test("schema check rejects duplicates, gaps and wrong types", () => {
  const errors = (rows: Cell[][]) => schemaErrors({ name: "ga4_channel_daily", rows });
  assert.deepEqual(errors([day("2025-01-01", 1)]), []);
  assert.equal(errors([day("2025-01-01", 1), day("2025-01-01", 2)]).length, 1);
  for (const bad of [null, -1, 1.5, "3", Number.NaN]) assert.equal(errors([day("2025-01-01", bad)]).length, 1);
  assert.equal(errors([]).length, 1);
  assert.equal(header("ga4_channel_daily").length, 4);
});
