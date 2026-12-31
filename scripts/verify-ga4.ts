import { analyticsadmin, type analyticsadmin_v1beta } from "@googleapis/analyticsadmin";
import { analyticsdata } from "@googleapis/analyticsdata";
import { addDays, todayIn } from "../src/lib/dates";
import { optionalEnv } from "../src/lib/env";
import { getReadClient } from "../src/lib/google/oauth";
import { counted, looksLikeAcefone, run } from "./_shared";

run(async () => {
  const auth = await getReadClient();
  const admin = analyticsadmin({ version: "v1beta", auth, retry: false });

  const accounts: analyticsadmin_v1beta.Schema$GoogleAnalyticsAdminV1betaAccountSummary[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await counted(admin.accountSummaries.list({ pageSize: 200, pageToken }));
    accounts.push(...(data.accountSummaries ?? []));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);

  const all = accounts.flatMap((account) =>
    (account.propertySummaries ?? []).map((property) => ({
      account: account.displayName,
      name: property.displayName,
      id: property.property!.replace("properties/", ""),
    })),
  );
  const matches = all.filter((p) => looksLikeAcefone(p.name, p.account));
  console.log(
    `Accessible accounts: ${accounts.length}; properties: ${all.length}; appearing to be Acefone: ${matches.length}`,
  );
  // Other clients' properties are counted, not named, unless --all is passed.
  if (process.argv.includes("--all")) console.table(all);

  const details = [];
  for (const match of matches) {
    const { data } = await counted(admin.properties.get({ name: `properties/${match.id}` }));
    details.push({
      name: data.displayName,
      id: match.id,
      timezone: data.timeZone,
      currency: data.currencyCode,
      created: data.createTime?.slice(0, 10),
    });
  }
  console.table(details);

  const id = optionalEnv("GA4_PROPERTY_ID");
  if (!id) {
    console.log("GA4_PROPERTY_ID is not confirmed yet, so no report was requested.");
    return;
  }
  if (!all.some((p) => p.id === id)) throw new Error("GA4_PROPERTY_ID is not an accessible property.");
  const timeZone =
    details.find((d) => d.id === id)?.timezone ??
    (await counted(admin.properties.get({ name: `properties/${id}` }))).data.timeZone!;

  // GA4 can take up to 48 hours to finish processing a day.
  const endDate = addDays(todayIn(timeZone), -3);
  const startDate = addDays(endDate, -6);
  const { data } = await counted(
    analyticsdata({ version: "v1beta", auth, retry: false }).properties.batchRunReports({
      property: `properties/${id}`,
      requestBody: {
        requests: [
          { dateRanges: [{ startDate, endDate }], metrics: [{ name: "sessions" }] },
          {
            dateRanges: [{ startDate, endDate }],
            dimensions: [{ name: "sessionDefaultChannelGroup" }],
            metrics: [{ name: "sessions" }],
          },
        ],
      },
    }),
  );
  const [total, channels] = data.reports!;
  const channel = (name: string) =>
    channels.rows?.find((row) => row.dimensionValues![0].value === name)?.metricValues![0].value ??
    "no row returned";
  console.log(`\nProperty ${id}, ${startDate} to ${endDate} (${timeZone})`);
  console.table({
    "Total sessions": total.rows?.[0]?.metricValues![0].value ?? "no row returned",
    "Organic Search sessions": channel("Organic Search"),
    "Direct sessions": channel("Direct"),
  });
  console.log(
    `Channel rows: ${channels.rows?.length ?? 0}; thresholding applied: ${Boolean(channels.metadata?.subjectToThresholding)}; sampled: ${Boolean(channels.metadata?.samplingMetadatas?.length)}`,
  );
});
