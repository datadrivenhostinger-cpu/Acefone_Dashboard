import { searchconsole } from "@googleapis/searchconsole";
import { addDays, todayIn } from "../src/lib/dates";
import { optionalEnv } from "../src/lib/env";
import { getReadClient } from "../src/lib/google/oauth";
import { counted, looksLikeAcefone, run } from "./_shared";

run(async () => {
  const gsc = searchconsole({ version: "v1", auth: await getReadClient(), retry: false });
  const sites = (await counted(gsc.sites.list())).data.siteEntry ?? [];
  const matches = sites.filter((site) => looksLikeAcefone(site.siteUrl));

  // Other clients' properties are counted, not named, unless --all is passed.
  const shown = process.argv.includes("--all") ? sites : matches;
  console.log(`Accessible properties: ${sites.length}; appearing to be Acefone: ${matches.length}`);
  console.table(
    shown.map((site) => ({
      property: site.siteUrl,
      permission: site.permissionLevel,
      acefone: looksLikeAcefone(site.siteUrl),
    })),
  );

  const property = optionalEnv("GSC_PROPERTY");
  if (!property) {
    console.log("GSC_PROPERTY is not confirmed yet, so no performance query was made.");
    return;
  }
  if (!sites.some((site) => site.siteUrl === property)) {
    throw new Error("GSC_PROPERTY does not exactly match an accessible property.");
  }

  // Search Console dates are in Pacific time. Ask for final data only over a
  // slightly wider window, then keep the latest seven days it returned.
  const today = todayIn("America/Los_Angeles");
  const { data } = await counted(
    gsc.searchanalytics.query({
      siteUrl: property,
      requestBody: {
        startDate: addDays(today, -12),
        endDate: addDays(today, -1),
        dimensions: ["date"],
        dataState: "final",
      },
    }),
  );
  const rows = (data.rows ?? []).slice(-7);
  console.log(`\n${property}, finalized data, web search`);
  if (rows.length === 0) {
    console.log("EMPTY RESPONSE: no rows returned. This is not a confirmed zero.");
    return;
  }
  console.log(`Range: ${rows[0].keys![0]} to ${rows.at(-1)!.keys![0]}; rows: ${rows.length}`);
  console.table(
    rows.map((row) => ({
      date: row.keys![0],
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: `${((row.ctr ?? 0) * 100).toFixed(2)}%`,
      position: row.position?.toFixed(2),
    })),
  );
  if (rows.length < 7) console.log("WARNING: fewer than seven finalized days were returned.");
});
