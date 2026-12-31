import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { sheets_v4 } from "@googleapis/sheets";
import { DATASETS, header, type Table } from "../src/lib/pipeline/datasets";
import { publish } from "../src/lib/pipeline/publish";

type Tab = { id: number; title: string; cells: unknown[][]; rows: number; columns: number };

/** Just enough of the Sheets API to run a publish in memory. */
function fakeSheets(tabs: Tab[], corrupt = false) {
  let nextId = 100;
  const at = (range: string) => {
    const [, title, from] = range.match(/^'?([^'!]+)'?(?:!A(\d+))?/)!;
    return { tab: tabs.find((t) => t.title === title)!, from: Number(from ?? 1) - 1 };
  };
  const trimmed = (tab: Tab) => tab.cells.map((r) => r.slice(0, r.findLastIndex((v) => v !== "") + 1));
  const client = {
    spreadsheets: {
      get: async () => ({
        data: { sheets: tabs.map((t) => ({ properties: { sheetId: t.id, title: t.title, gridProperties: { rowCount: t.rows, columnCount: t.columns } } })) },
      }),
      batchUpdate: async ({ requestBody }: { requestBody: { requests: sheets_v4.Schema$Request[] } }) => ({
        data: {
          replies: requestBody.requests.map((r) => {
            if (r.deleteSheet) tabs.splice(tabs.findIndex((t) => t.id === r.deleteSheet!.sheetId), 1);
            if (r.updateCells) tabs.find((t) => t.id === r.updateCells!.range!.sheetId)!.cells = [];
            const p = r.updateSheetProperties?.properties;
            if (p) {
              const tab = tabs.find((t) => t.id === p.sheetId)!;
              tab.title = p.title ?? tab.title;
              tab.rows = p.gridProperties?.rowCount ?? tab.rows;
              tab.columns = p.gridProperties?.columnCount ?? tab.columns;
            }
            const a = r.addSheet?.properties;
            if (!a) return {};
            const sheetId = (nextId += 1);
            tabs.push({ id: sheetId, title: a.title!, cells: [], rows: a.gridProperties!.rowCount!, columns: a.gridProperties!.columnCount! });
            return { addSheet: { properties: { sheetId, title: a.title } } };
          }),
        },
      }),
      values: {
        get: async ({ range }: { range: string }) => ({ data: { values: at(range).tab.cells } }),
        batchGet: async ({ ranges }: { ranges: string[] }) => ({ data: { valueRanges: ranges.map((r) => ({ values: trimmed(at(r).tab) })) } }),
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: unknown[][] }[] } }) => {
          for (const { range, values } of requestBody.data) {
            const { tab, from } = at(range);
            values.forEach((row, i) => (tab.cells[from + i] = [...row]));
            if (corrupt) tab.cells[1][0] = "changed";
          }
          return { data: {} };
        },
      },
    },
  };
  return client as unknown as sheets_v4.Sheets;
}

const daily = (...dates: string[]): Table => ({ name: "gsc_daily", rows: dates.map((d) => [d, "india", "undisclosed", 1, 2, null]) });
const pages = (current: number | null): Table => ({
  name: "pages",
  rows: [["week", "2026-01-05", "2026-01-11", "2026-01-11", "complete", "worldwide", "/", "organic_sessions", current, null, null, null]],
});

async function inTemp(body: (backup: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "acefone-pub-"));
  try {
    await body(path.join(dir, "backup.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("first publish reuses an empty Sheet1; the next keeps older dates and saves a copy", () =>
  inTemp(async (backup) => {
    const tabs: Tab[] = [{ id: 0, title: "Sheet1", cells: [], rows: 1000, columns: 26 }];
    const client = fakeSheets(tabs);
    await publish(client, "id", "raw", [daily("2026-01-01", "2026-01-02")], backup);
    assert.deepEqual(tabs.map((t) => [t.id, t.title, t.rows, t.columns]), [[0, "gsc_daily", 3, 6]]);
    assert.deepEqual(tabs[0].cells[0], header("gsc_daily"));
    assert.ok(!existsSync(backup));

    await publish(client, "id", "raw", [daily("2026-01-02", "2026-01-03")], backup);
    assert.equal(tabs.length, 1);
    assert.deepEqual(tabs[0].cells.slice(1).map((r) => r[0]), ["2026-01-01", "2026-01-02", "2026-01-03"]);
    assert.ok(existsSync(backup));
  }));

test("a Sheet1 with content is left alone", () =>
  inTemp(async (backup) => {
    const tabs: Tab[] = [{ id: 0, title: "Sheet1", cells: [["notes"]], rows: 1000, columns: 26 }];
    await publish(fakeSheets(tabs), "id", "raw", [daily("2026-01-01")], backup);
    assert.deepEqual(tabs.map((t) => t.title), ["Sheet1", "gsc_daily"]);
  }));

test("a bad read-back stops before the swap and leaves live tabs unchanged", () =>
  inTemp(async (backup) => {
    const tabs: Tab[] = [{ id: 0, title: "Sheet1", cells: [], rows: 1000, columns: 26 }];
    await assert.rejects(publish(fakeSheets(tabs, true), "id", "raw", [daily("2026-01-01")], backup), /read-back differs/);
    assert.deepEqual(tabs.map((t) => [t.title, t.cells.length]), [["Sheet1", 0]]);
  }));

test("a tab with unexpected columns is never overwritten", () =>
  inTemp(async (backup) => {
    const tabs: Tab[] = [{ id: 5, title: "gsc_daily", cells: [["something", "else"]], rows: 1, columns: 2 }];
    await assert.rejects(publish(fakeSheets(tabs), "id", "raw", [daily("2026-01-01")], backup), /unexpected columns/);
    assert.equal(tabs[0].cells[0][0], "something");
  }));

test("unavailable values read N/A in the report and come back as null", () =>
  inTemp(async (backup) => {
    const tabs: Tab[] = [];
    const client = fakeSheets(tabs);
    await publish(client, "id", "report", [pages(null)], backup);
    assert.equal(tabs[0].cells[1][8], "N/A");
    await publish(client, "id", "report", [pages(3)], backup);
    assert.equal(tabs[0].cells[1][8], 3);
    assert.equal(DATASETS.pages.columns[8].nullable, true);
  }));
