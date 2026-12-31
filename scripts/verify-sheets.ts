import { requireEnv } from "../src/lib/env";
import { describeError } from "../src/lib/google/errors";
import { parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { counted, run } from "./_shared";

const SPREADSHEETS = [
  ["Raw Data", "RAW_DATA_SPREADSHEET_ID"],
  ["Performance Report", "PERFORMANCE_REPORT_SPREADSHEET_ID"],
] as const;

run(async () => {
  const targets = SPREADSHEETS.map(([label, name]) => ({
    label,
    spreadsheetId: parseSpreadsheetId(requireEnv(name)),
  }));
  if (targets[0].spreadsheetId === targets[1].spreadsheetId) {
    throw new Error("Both settings point to the same spreadsheet.");
  }
  const client = sheetsClient();
  for (const { label, spreadsheetId } of targets) {
    try {
      const { data } = await counted(
        client.spreadsheets.get({ spreadsheetId, fields: "properties.title,sheets.properties.title" }),
      );
      const names = (data.sheets ?? []).map((sheet) => sheet.properties?.title);
      console.log(`${label}: READ OK\n  title: ${data.properties?.title}\n  worksheets: ${names.join(", ")}`);
    } catch (error) {
      const { kind, message } = describeError(error);
      console.log(`${label}: FAILED [${kind}] ${message}`);
      process.exitCode = 1;
    }
  }
  console.log("Editor access is tested separately: npm run verify:sheets-write");
});
