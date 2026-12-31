import { mkdirSync, writeFileSync } from "node:fs";
import { requireEnv } from "../src/lib/env";
import { parseSpreadsheetId, sheetsClient } from "../src/lib/google/sheets";
import { columnBelowHeader, keywordKey, mergeKeywordLists } from "../src/lib/references";
import { counted, run } from "./_shared";

const KEYWORD_TABS = {
  "Targeted Keywords": "Targeted KWs GSC",
  "Cloud Telephony": "Cloud Telephony (GSC)",
  "AI Voice Agent": "AI Voice Agents (GSC)",
  Dialer: "Dialer (GSC)",
  "Contact Center": "Contact center (GSC)",
};
const PAGES_TAB = "Pages";
/** Rows in the Page column that are not pages. */
const NOT_PAGES = new Set(["(not set)", "Total Traffic"]);

run(async () => {
  const client = sheetsClient(); // Read-only scope.
  const read = async (spreadsheetId: string, tabs: string[]) =>
    (
      await counted(
        client.spreadsheets.values.batchGet({ spreadsheetId, ranges: tabs.map((t) => `'${t}'`) }),
      )
    ).data.valueRanges!.map((range) => range.values ?? []);

  const tabs = await read(
    parseSpreadsheetId(requireEnv("KEYWORD_REFERENCE_SPREADSHEET_ID")),
    Object.values(KEYWORD_TABS),
  );
  const lists: Record<string, string[]> = {};
  Object.keys(KEYWORD_TABS).forEach((name, i) => {
    lists[name] = columnBelowHeader(tabs[i], "Keyword");
    const distinct = new Set(lists[name].map(keywordKey)).size;
    console.log(`${name}: ${lists[name].length} rows, ${distinct} distinct`);
  });
  const keywords = mergeKeywordLists(lists);
  console.log(`Distinct keywords overall: ${keywords.length}`);

  const [pagesTab] = await read(parseSpreadsheetId(requireEnv("PAGES_REFERENCE_SPREADSHEET_ID")), [
    PAGES_TAB,
  ]);
  const pages = columnBelowHeader(pagesTab, "Page").filter((page) => !NOT_PAGES.has(page.trim()));
  console.log(`Selected pages: ${pages.length} rows, ${new Set(pages).size} distinct`);

  mkdirSync("data/reference", { recursive: true });
  writeFileSync("data/reference/keywords.json", JSON.stringify(keywords, null, 2));
  writeFileSync("data/reference/pages.json", JSON.stringify(pages, null, 2));
});
