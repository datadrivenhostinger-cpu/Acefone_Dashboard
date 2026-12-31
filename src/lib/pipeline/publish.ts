import type { sheets_v4 } from "@googleapis/sheets";
import { columnLetters } from "../google/sheets";
import { type Cell, DATASETS, header, mergeRows, type Table } from "./datasets";
import { request } from "./retry";
import { writeJson } from "./store";

const STAGING = "_staging_";
const CELLS_PER_WRITE = 150_000;

export type Published = { table: string; rows: number; cells: number };

/** Report tabs are read by people, so unavailable values say N/A there. Raw tabs leave them blank. */
function toSheet(sheet: "raw" | "report", value: Cell): string | number {
  return value ?? (sheet === "report" ? "N/A" : "");
}

function fromSheet(sheet: "raw" | "report", nullable: boolean | undefined, value: unknown): Cell {
  if (value === undefined || value === "" || (sheet === "report" && nullable && value === "N/A")) return null;
  return value as string | number;
}

type Tab = { id: number; title: string; rows: number; columns: number };

/**
 * Publishes tables to one spreadsheet without ever showing half-written data:
 * write to staging tabs, read every cell back, then swap all tabs in one atomic request.
 * Any failure before the swap leaves the live tabs untouched.
 */
export async function publish(
  client: sheets_v4.Sheets,
  spreadsheetId: string,
  sheet: "raw" | "report",
  tables: Table[],
  backupFile: string,
  /** Restoring a copy replaces tabs outright instead of merging by date. */
  { replace = false } = {},
): Promise<{ published: Published[]; totalCells: number }> {
  const call = <T>(label: string, run: () => Promise<T>) => request("sheets", `${sheet}: ${label}`, run);
  const range = (title: string, name: string, from: number, count: number) =>
    `'${title}'!A${from}:${columnLetters(header(name).length - 1)}${from + count - 1}`;
  const readTabs = async (): Promise<Tab[]> => {
    const { data } = await call("read tab list", () =>
      client.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetId,title,gridProperties)" }),
    );
    return data.sheets!.map(({ properties: p }) => ({
      id: p!.sheetId!,
      title: p!.title!,
      rows: p!.gridProperties!.rowCount!,
      columns: p!.gridProperties!.columnCount!,
    }));
  };
  const readAll = async (label: string, wanted: { title: string; name: string; rows: number }[]) => {
    const { data } = await call(label, () =>
      client.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: wanted.map((t) => range(t.title, t.name, 1, t.rows)),
        valueRenderOption: "UNFORMATTED_VALUE",
      }),
    );
    return data.valueRanges!.map((v, i) => {
      const { columns } = DATASETS[wanted[i].name];
      const [top = [], ...body] = v.values ?? [];
      return { head: top.map(String), rows: body.map((r) => columns.map((c, n) => fromSheet(sheet, c.nullable, r[n]))) };
    });
  };

  // 1. Merge with what is already published, after saving a local copy of it.
  let tabs = await readTabs();
  const live = tables.flatMap((t) => {
    const tab = tabs.find((x) => x.title === t.name);
    return tab ? [{ title: t.name, name: t.name, rows: tab.rows }] : [];
  });
  const existing = new Map<string, Cell[][]>();
  if (live.length > 0) {
    const contents = await readAll("read published rows", live);
    contents.forEach(({ head, rows }, i) => {
      const { name } = live[i];
      if (head.join() !== header(name).join()) throw new Error(`Tab "${name}" has unexpected columns. Nothing was changed.`);
      existing.set(name, rows);
    });
    writeJson(backupFile, { tables: [...existing].map(([name, rows]) => ({ name, rows })) });
    console.log(`  Saved a copy of ${live.length} published tabs to ${backupFile}`);
  }
  const merged = tables.map((t) => ({ name: t.name, rows: replace ? t.rows : mergeRows(t.name, existing.get(t.name) ?? [], t.rows) }));

  // 2. Create staging tabs sized to the data. An untouched Sheet1 is reused; leftovers from a failed run are replaced.
  const stale = tabs.filter((t) => t.title.startsWith(STAGING));
  const spare = tabs.find((t) => t.title === "Sheet1");
  let reuse: Tab | undefined;
  if (spare) {
    const { data } = await call("check Sheet1 is empty", () =>
      client.spreadsheets.values.get({ spreadsheetId, range: "Sheet1" }),
    );
    if (!data.values?.length) reuse = spare;
  }
  const grid = (t: Table) => ({ rowCount: t.rows.length + 1, columnCount: header(t.name).length, frozenRowCount: 1 });
  const { data: created } = await call("create staging tabs", () =>
    client.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          ...stale.map((t) => ({ deleteSheet: { sheetId: t.id } })),
          ...merged.map((t, i): sheets_v4.Schema$Request =>
            i === 0 && reuse
              ? {
                  updateSheetProperties: {
                    properties: { sheetId: reuse.id, title: STAGING + t.name, gridProperties: grid(t) },
                    fields: "title,gridProperties(rowCount,columnCount,frozenRowCount)",
                  },
                }
              : { addSheet: { properties: { title: STAGING + t.name, gridProperties: grid(t) } } },
          ),
        ],
      },
    }),
  );
  const added = created.replies!.flatMap((r) => (r.addSheet ? [r.addSheet.properties!] : []));
  const stagingId = (name: string) =>
    added.find((p) => p.title === STAGING + name)?.sheetId ?? reuse!.id;

  try {
    // 3. Write, packing small tables together.
    let pending: sheets_v4.Schema$ValueRange[] = [];
    let size = 0;
    const flush = async () => {
      if (pending.length === 0) return;
      const data = pending;
      pending = [];
      size = 0;
      await call("write rows", () =>
        client.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data } }, { timeout: 180_000 }),
      );
    };
    for (const t of merged) {
      const width = header(t.name).length;
      const body: (string | number)[][] = [header(t.name), ...t.rows.map((r) => r.map((v) => toSheet(sheet, v)))];
      const step = Math.floor(CELLS_PER_WRITE / width);
      for (let from = 0; from < body.length; from += step) {
        const part = body.slice(from, from + step);
        if (size + part.length * width > CELLS_PER_WRITE) await flush();
        pending.push({ range: range(STAGING + t.name, t.name, from + 1, part.length), values: part });
        size += part.length * width;
      }
    }
    await flush();

    // 4. Read every cell back before anything goes live.
    for (const t of merged) {
      const [{ head, rows }] = await readAll(`read back ${t.name}`, [
        { title: STAGING + t.name, name: t.name, rows: t.rows.length + 1 },
      ]);
      const wrong = t.rows.findIndex((r, i) => r.some((v, n) => v !== rows[i]?.[n]));
      if (head.join() !== header(t.name).join() || rows.length !== t.rows.length || wrong !== -1) {
        throw new Error(`${t.name}: read-back differs from what was written${wrong === -1 ? "" : ` at row ${wrong + 2}`}.`);
      }
    }
  } catch (error) {
    // Live tabs were never touched. Remove staging, except a reused Sheet1, which gets its name back.
    await call("remove staging tabs", () =>
      client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            ...(reuse
              ? [
                  { updateCells: { range: { sheetId: reuse.id }, fields: "userEnteredValue" } },
                  { updateSheetProperties: { properties: { sheetId: reuse.id, title: "Sheet1" }, fields: "title" } },
                ]
              : []),
            ...added.map((p) => ({ deleteSheet: { sheetId: p.sheetId } })),
          ],
        },
      }),
    ).catch(() => console.log("  Staging tabs could not be removed; the next publish replaces them."));
    throw error;
  }

  // 5. Swap everything in one request: it all happens or none of it does.
  const isPercent = (name: string) => name === "ctr" || name === "previous_ctr" || name.endsWith("_pct");
  await call("swap staging into place", () =>
    client.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          ...tabs.filter((t) => existing.has(t.title)).map((t) => ({ deleteSheet: { sheetId: t.id } })),
          ...merged.flatMap((t, index): sheets_v4.Schema$Request[] => {
            const sheetId = stagingId(t.name);
            return [
              { updateSheetProperties: { properties: { sheetId, title: t.name, index }, fields: "title,index" } },
              {
                repeatCell: {
                  range: { sheetId, endRowIndex: 1 },
                  cell: { userEnteredFormat: { textFormat: { bold: true } } },
                  fields: "userEnteredFormat.textFormat.bold",
                },
              },
              ...header(t.name).flatMap((name, c) =>
                isPercent(name)
                  ? [
                      {
                        repeatCell: {
                          range: { sheetId, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 },
                          cell: { userEnteredFormat: { numberFormat: { type: "PERCENT", pattern: "0.00%" } } },
                          fields: "userEnteredFormat.numberFormat",
                        },
                      },
                    ]
                  : [],
              ),
            ];
          }),
        ],
      },
    }),
  );
  tabs = await readTabs();
  return {
    published: merged.map((t) => {
      const tab = tabs.find((x) => x.title === t.name)!;
      return { table: t.name, rows: tab.rows - 1, cells: tab.rows * tab.columns };
    }),
    totalCells: tabs.reduce((a, t) => a + t.rows * t.columns, 0),
  };
}
