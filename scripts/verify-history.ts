import { analyticsadmin } from "@googleapis/analyticsadmin";
import { analyticsdata } from "@googleapis/analyticsdata";
import { searchconsole } from "@googleapis/searchconsole";
import { addDays, subtractMonths, todayIn } from "../src/lib/dates";
import { requireEnv } from "../src/lib/env";
import { describeError } from "../src/lib/google/errors";
import { getAuthorizedClient } from "../src/lib/google/oauth";
import { counted, run } from "./_shared";

const MONTHS = 15;

/** One seven-day probe; only if that is empty, one single-row probe for the first date with data. */
async function probe(
  label: string,
  start: string,
  query: (startDate: string, endDate: string, limit: number) => Promise<string[]>,
  today: string,
): Promise<void> {
  const end = addDays(start, 6);
  try {
    const dates = await query(start, end, 7);
    if (dates.length > 0) {
      console.log(`${label}: AVAILABLE ${start} to ${end}; ${dates.length} of 7 days returned rows`);
      return;
    }
    const [first] = await query(start, addDays(today, -3), 1);
    console.log(
      first
        ? `${label}: EMPTY RESPONSE for ${start} to ${end}; first date with rows is ${first}`
        : `${label}: EMPTY RESPONSE for the whole ${MONTHS}-month window (not a confirmed zero)`,
    );
  } catch (error) {
    const { kind, message } = describeError(error);
    console.log(`${label}: FAILED [${kind}] ${message}`);
    process.exitCode = 1;
  }
}

run(async () => {
  const siteUrl = requireEnv("GSC_PROPERTY");
  const property = `properties/${requireEnv("GA4_PROPERTY_ID")}`;
  const auth = await getAuthorizedClient();
  const gsc = searchconsole({ version: "v1", auth, retry: false });
  const ga4 = analyticsdata({ version: "v1beta", auth, retry: false });
  const admin = analyticsadmin({ version: "v1beta", auth, retry: false });

  const gscToday = todayIn("America/Los_Angeles");
  await probe(
    "GSC clicks/impressions/CTR/position",
    subtractMonths(gscToday, MONTHS),
    async (startDate, endDate, rowLimit) => {
      const { data } = await counted(
        gsc.searchanalytics.query({
          siteUrl,
          requestBody: { startDate, endDate, dimensions: ["date"], rowLimit },
        }),
      );
      return (data.rows ?? []).map((row) => row.keys![0]);
    },
    gscToday,
  );

  const details = (await counted(admin.properties.get({ name: property }))).data;
  console.log(`GA4 property created: ${details.createTime?.slice(0, 10)}`);
  const ga4Today = todayIn(details.timeZone!);
  await probe(
    "GA4 sessions",
    subtractMonths(ga4Today, MONTHS),
    async (startDate, endDate, limit) => {
      const { data } = await counted(
        ga4.properties.runReport({
          property,
          requestBody: {
            dateRanges: [{ startDate, endDate }],
            dimensions: [{ name: "date" }],
            metrics: [{ name: "sessions" }],
            orderBys: [{ dimension: { dimensionName: "date" } }],
            limit: String(limit),
          },
        }),
      );
      return (data.rows ?? []).map((row) => row.dimensionValues![0].value!);
    },
    ga4Today,
  );
  console.log("Search Console keeps about 16 months of data, so the oldest days expire daily.");
});
