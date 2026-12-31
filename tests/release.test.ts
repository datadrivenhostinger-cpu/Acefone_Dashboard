import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { JWT } from "google-auth-library";
import schedule from "../config/schedule.json";
import { getReadClient, OAUTH_SCOPES } from "../src/lib/google/oauth";
import { lateSources, releaseProblems } from "../src/lib/pipeline/release";

const span = (start: string, end: string) => ({ start, end });
const before = { range: { gsc: span("2025-09-01", "2026-12-28"), ga4: span("2025-09-01", "2026-12-27") }, rowCounts: { gsc_daily: 1000, keywords: 500 } };

test("a release may only add to history", () => {
  const next = { range: { gsc: span("2025-09-01", "2027-01-02"), ga4: span("2025-09-01", "2027-01-02") }, rowCounts: { gsc_daily: 1040, keywords: 498 } };
  assert.deepEqual(releaseProblems(null, next), []);
  assert.deepEqual(releaseProblems(before, next), [], "a few revised rows are normal");
  assert.equal(releaseProblems(before, { ...next, rowCounts: { gsc_daily: 1040 } }).length, 1, "a table that vanished");
  assert.equal(releaseProblems(before, { ...next, rowCounts: { gsc_daily: 900, keywords: 500 } }).length, 1);
  assert.equal(releaseProblems(before, { ...next, range: { ...next.range, gsc: span("2025-10-01", "2026-12-20") } }).length, 2, "later start and earlier end");
});

test("a late source is named, never filled in", () => {
  assert.deepEqual(lateSources({ gsc: span("", "2027-01-02"), ga4: span("", "2027-01-02") }, "2027-01-05"), []);
  const late = lateSources({ gsc: span("", "2027-01-01"), ga4: span("", "2027-01-02") }, "2027-01-05");
  assert.equal(late.length, 1);
  assert.match(late[0], /Search Console is final only to 2027-01-01.*2027-01-02/);
});

test("the service account is used only when chosen, and only to read", async (t) => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "acefone-")), "account.json");
  writeFileSync(file, JSON.stringify({ client_email: "robot@example.com", private_key: "not a real key" }));
  const old = { ...process.env };
  t.after(() => void (process.env = old));
  process.env.GOOGLE_SERVICE_ACCOUNT_PATH = file;
  process.env.GOOGLE_READ_AUTH = "service-account";
  const client = await getReadClient();
  assert.ok(client instanceof JWT);
  assert.deepEqual(client.scopes, OAUTH_SCOPES);
  assert.ok(OAUTH_SCOPES.every((s) => s.endsWith(".readonly")));
  process.env.GOOGLE_READ_AUTH = "both";
  await assert.rejects(getReadClient, /must be/);
});

test("the schedule is Tuesday 6:00 AM in India and switched off", () => {
  assert.equal(schedule.enabled, false);
  assert.equal(schedule.retention.enabled, false);
  const [minute, hour, , , weekday] = schedule.jobs[0].cron.split(" ").map(Number);
  const at = new Date(Date.UTC(2027, 0, 3 + weekday, hour, minute)); // January 3, 2027 is a Sunday.
  assert.equal(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "long", hour: "numeric", minute: "2-digit" }).format(at).replace(/\s/g, " "), "Tuesday 6:00 AM");
});
