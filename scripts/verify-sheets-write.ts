import { randomUUID } from "node:crypto";
import { requireEnv } from "../src/lib/env";
import { describeError } from "../src/lib/google/errors";
import { columnLetters, parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { counted, run } from "./_shared";

const SPREADSHEETS = [
  ["Raw Data", "RAW_DATA_SPREADSHEET_ID"],
  ["Performance Report", "PERFORMANCE_REPORT_SPREADSHEET_ID"],
] as const;

type Client = ReturnType<typeof sheetsClient>;

/** Uses the last cell of the first worksheet, and only if it lies outside all existing data. */
async function testWrite(client: Client, spreadsheetId: string): Promise<string> {
  const { data } = await counted(
    client.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(title,gridProperties)" }),
  );
  const sheet = data.sheets![0].properties!;
  const rows = sheet.gridProperties!.rowCount!;
  const columns = sheet.gridProperties!.columnCount!;
  const quoted = `'${sheet.title!.replace(/'/g, "''")}'`;
  const range = `${quoted}!${columnLetters(columns - 1)}${rows}`;

  const used = (await counted(client.spreadsheets.values.get({ spreadsheetId, range: quoted }))).data
    .values ?? [];
  if (used.length >= rows || used.some((row) => row.length >= columns)) {
    throw new Error(`No clearly unused cell: data reaches the last row or column of ${quoted}.`);
  }

  // Full cell state, including format, notes and validation.
  const snapshot = async () =>
    JSON.stringify(
      (
        await counted(
          client.spreadsheets.get({
            spreadsheetId,
            ranges: [range],
            fields: "sheets.data.rowData.values",
          }),
        )
      ).data.sheets?.[0].data?.[0].rowData?.[0]?.values?.[0] ?? {},
    );
  const readValue = async () =>
    (await counted(client.spreadsheets.values.get({ spreadsheetId, range, valueRenderOption: "FORMULA" })))
      .data.values?.[0]?.[0];

  const before = await snapshot();
  if (/"(userEnteredValue|effectiveValue|note|dataValidation|pivotTable)"/.test(before)) {
    throw new Error(`${range} is not empty. Nothing was written.`);
  }

  const marker = `acefone-access-test-${randomUUID()}`;
  let readBack: unknown;
  try {
    await counted(
      client.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption: "RAW",
        requestBody: { values: [[marker]] },
      }),
    );
    readBack = await readValue();
  } finally {
    // Also covers a write that succeeded but whose reply was lost.
    if ((await readValue()) === marker) {
      await counted(client.spreadsheets.values.clear({ spreadsheetId, range }));
    }
  }
  if (readBack !== marker) throw new Error(`${range}: the value read back did not match.`);
  if ((await snapshot()) !== before) throw new Error(`${range} differs from its original state. Check it.`);
  return range;
}

run(async () => {
  if (!process.argv.includes("--confirm")) {
    throw new Error("This writes to live spreadsheets. Re-run with: -- --confirm");
  }
  const client = sheetsClient({ write: true });
  for (const [label, name] of SPREADSHEETS) {
    try {
      const range = await testWrite(client, parseSpreadsheetId(requireEnv(name)));
      console.log(`${label}: WRITE OK at ${range}; read back, cleared, original state confirmed`);
    } catch (error) {
      const { kind, message } = describeError(error);
      console.log(`${label}: FAILED [${kind}] ${message}`);
      process.exitCode = 1;
    }
  }
});
