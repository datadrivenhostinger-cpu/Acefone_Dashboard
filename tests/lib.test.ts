import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { looksLikeAcefone } from "../scripts/_shared";
import { addDays, subtractMonths, todayIn } from "../src/lib/dates";
import { describeError, isInvalidGrant, redact } from "../src/lib/google/errors";
import { missingScopes, OAUTH_SCOPES } from "../src/lib/google/oauth";
import { columnLetters, parseSpreadsheetId } from "../src/lib/google/sheets";
import {
  daysUntilTestingExpiry,
  mergeTokens,
  readTokens,
  writeTokens,
} from "../src/lib/google/token-store";

test("date arithmetic crosses years and clamps month ends", () => {
  assert.equal(addDays("2026-01-01", -1), "2025-12-31");
  assert.equal(subtractMonths("2026-12-29", 15), "2025-09-29");
  assert.equal(subtractMonths("2026-05-31", 3), "2026-02-28");
  assert.equal(subtractMonths("2026-01-31", 15), "2024-10-31");
});

test("today depends on the reporting timezone", () => {
  const now = new Date("2026-01-01T03:00:00Z");
  assert.equal(todayIn("America/Los_Angeles", now), "2025-12-31");
  assert.equal(todayIn("Asia/Kolkata", now), "2026-01-01");
});

test("spreadsheet IDs are read from URLs or bare IDs", () => {
  const id = "a".repeat(44);
  assert.equal(parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id);
  assert.equal(parseSpreadsheetId(` ${id} `), id);
  assert.throws(() => parseSpreadsheetId("https://example.com/file"));
});

test("column letters", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(columnLetters), ["A", "Z", "AA", "ZZ", "AAA"]);
});

test("Acefone matching", () => {
  assert.ok(looksLikeAcefone("sc-domain:acefone.com"));
  assert.ok(looksLikeAcefone(undefined, "Ace Fone"));
  assert.ok(!looksLikeAcefone("https://example.com/", null));
});

test("both scopes are required", () => {
  assert.deepEqual(missingScopes(OAUTH_SCOPES.join(" ")), []);
  assert.deepEqual(missingScopes(OAUTH_SCOPES[0]), [OAUTH_SCOPES[1]]);
  assert.equal(missingScopes(undefined).length, 2);
});

test("errors are classified and secrets removed", () => {
  const error = (status: number, data?: unknown) => ({ message: "x", response: { status, data } });
  assert.equal(describeError(error(401)).kind, "authentication");
  assert.equal(describeError(error(403)).kind, "permission");
  assert.equal(describeError(error(403, { reason: "SERVICE_DISABLED" })).kind, "api-disabled");
  assert.equal(describeError(error(403, { reason: "quotaExceeded" })).kind, "quota");
  assert.equal(describeError(error(400)).kind, "invalid-or-unsupported");
  assert.ok(isInvalidGrant(error(400, { error: "invalid_grant" })));
  assert.equal(redact("a ya29.fake-token b 1//fake-refresh"), "a [redacted] b [redacted]");
});

test("tokens round-trip, survive refresh, and tolerate a corrupt file", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "acefone-test-"));
  try {
    const file = path.join(dir, "tokens", "t.json");
    assert.equal(readTokens(file), null);
    const stored = { access_token: "old", refresh_token: "keep", authorized_at: "2026-01-01T00:00:00Z" };
    writeTokens(file, stored);
    assert.deepEqual(readTokens(file), stored);
    const merged = mergeTokens(stored, { access_token: "new" });
    assert.equal(merged.access_token, "new");
    assert.equal(merged.refresh_token, "keep");
    writeFileSync(file, "{broken");
    assert.equal(readTokens(file), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("testing-mode expiry counts from sign-in, not from refresh", () => {
  const start = "2026-01-01T00:00:00Z";
  assert.equal(daysUntilTestingExpiry(start, Date.parse("2026-01-03T00:00:00Z")), 5);
  assert.ok(daysUntilTestingExpiry(start, Date.parse("2026-01-09T00:00:00Z")) < 0);
});
