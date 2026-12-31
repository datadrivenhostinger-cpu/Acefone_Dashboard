import { analyticsdata } from "@googleapis/analyticsdata";
import { searchconsole } from "@googleapis/searchconsole";
import { addDays, subtractMonths, todayIn } from "../src/lib/dates";
import { requireEnv, requirePath } from "../src/lib/env";
import { getReadClient, readAuthMode } from "../src/lib/google/oauth";
import { oauthSecrets } from "../src/lib/google/refresh";
import { daysUntilTestingExpiry, readTokens } from "../src/lib/google/token-store";
import { mondayOf } from "../src/lib/periods";
import { fetchGa4, fetchGsc } from "../src/lib/pipeline/fetch";
import { aiDiscoveryJob, ga4AdditionJobs, ga4JobsForCompatibility, gscAdditionJobs, nextSpan } from "../src/lib/pipeline/jobs";
import { request, requestsMade } from "../src/lib/pipeline/retry";
import { loadCheckpoint, readJson, writeJson } from "../src/lib/pipeline/store";
import { rules } from "../src/lib/rules";
import { clientJobLists, ga4JobList, gscJobList, keywordPageJobList, type Plan, PLAN_FILE, planRange, readReferences, updateStatus } from "./_data";
import { run } from "./_shared";


/** GA4 can take up to 48 hours to finish processing a day. */
const GA4_LAG_DAYS = 3;

run(async () => {
  const args = new Set(process.argv.slice(2));
  const siteUrl = requireEnv("GSC_PROPERTY");
  const property = `properties/${requireEnv("GA4_PROPERTY_ID")}`;
  const auth = await getReadClient(({ signInDaysLeft }) => {
    if (signInDaysLeft !== null) console.log(`Sign-in valid; about ${signInDaysLeft.toFixed(1)} days left.`);
  });
  if (readAuthMode() === "oauth" && !oauthSecrets()) {
    const authorizedAt = readTokens(requirePath("GOOGLE_OAUTH_TOKEN_PATH"))!.authorized_at;
    updateStatus({ authorizedAt });
    console.log(`Sign-in valid; about ${daysUntilTestingExpiry(authorizedAt).toFixed(1)} days left.`);
  } else {
    // The date of the sign-in is only known on the computer it was made on.
    updateStatus({ authorizedAt: undefined });
  }
  const gsc = searchconsole({ version: "v1", auth, retry: false });
  const ga4 = analyticsdata({ version: "v1beta", auth, retry: false });

  // Dates stay fixed in the plan so a resumed run asks for exactly the same data.
  let plan = readJson<Plan>(PLAN_FILE);
  const finalized = async () => {
    const pacific = todayIn("America/Los_Angeles");
    const { data } = await request("gsc", "latest-final-date", () =>
      gsc.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate: addDays(pacific, -12),
          endDate: pacific,
          dimensions: ["date"],
          dataState: "final",
        },
      }),
    );
    const latest = data.rows?.map((r) => r.keys![0]).sort().at(-1);
    if (!latest) throw new Error("Search Console returned no finalized dates.");
    return { latest, ga4End: addDays(todayIn("Asia/Calcutta"), -GA4_LAG_DAYS) };
  };
  if (args.has("--weekly")) {
    // Collects only new finalized dates, plus a short look back for revisions.
    if (!plan?.client) throw new Error('Run "npm run extract -- --client" once before a weekly run.');
    const covered = planRange(plan);
    const { latest, ga4End } = await finalized();
    const added = { gsc: nextSpan(covered.gsc.end, latest), ga4: nextSpan(covered.ga4.end, ga4End) };
    console.log(`Search Console: ${added.gsc ? `${added.gsc.start} to ${added.gsc.end}` : `nothing new after ${covered.gsc.end}`}`);
    console.log(`GA4: ${added.ga4 ? `${added.ga4.start} to ${added.ga4.end}` : `nothing new after ${covered.ga4.end}`}`);
    if (added.gsc || added.ga4) {
      plan = {
        ...plan,
        createdAt: new Date().toISOString(),
        additions: [...(plan.additions ?? []), added],
        client: {
          gsc: [...plan.client.gsc, ...(added.gsc ? [added.gsc] : [])],
          ga4: [...plan.client.ga4, ...(added.ga4 ? [added.ga4] : [])],
        },
        keywordPages: plan.keywordPages && [...plan.keywordPages, ...(added.gsc ? [added.gsc] : [])],
      };
      if (!args.has("--plan")) writeJson(PLAN_FILE, plan);
    }
  }
  if (args.has("--client") && plan && !plan.client) {
    const { gsc: g, ga4: a } = planRange(plan);
    plan = { ...plan, client: { gsc: [g], ga4: [a] } };
    if (!args.has("--plan")) writeJson(PLAN_FILE, plan);
  }
  if (args.has("--keyword-pages") && plan && !plan.keywordPages) {
    plan = { ...plan, keywordPages: [planRange(plan).gsc] };
    if (!args.has("--plan")) writeJson(PLAN_FILE, plan);
  }
  if (!plan || args.has("--refresh")) {
    const { latest, ga4End } = await finalized();
    // The first Monday on or after 15 months back, so every stored week is whole.
    // A refresh keeps the original start: history is only ever extended.
    const from = subtractMonths(ga4End < latest ? ga4End : latest, rules.historyMonths);
    const start = plan?.gsc.start ?? (mondayOf(from) === from ? from : addDays(mondayOf(from), 7));
    plan = {
      ...plan,
      createdAt: new Date().toISOString(),
      gsc: { start, end: latest },
      ga4: { start: plan?.ga4.start ?? start, end: ga4End },
      // A full refresh covers everything the weekly additions did.
      additions: undefined,
    };
    if (plan.client) {
      const { gsc: g, ga4: a } = planRange(plan);
      plan.client = { gsc: [g], ga4: [a] };
    }
    if (plan.keywordPages) plan.keywordPages = [planRange(plan).gsc];
    writeJson(PLAN_FILE, plan);
  }

  const backfill = process.argv.indexOf("--backfill-from");
  if (backfill !== -1) {
    const from = process.argv[backfill + 1] ?? "";
    if (!/^\d{4}-\d\d-01$/.test(from) || mondayOf(from) !== from || from >= plan.gsc.start || from >= plan.ga4.start) {
      throw new Error("--backfill-from needs an earlier date that is both a Monday and the first of a month.");
    }
    plan = { ...plan, backfillFrom: from };
    writeJson(PLAN_FILE, plan);
  }

  const { keywords, pages } = readReferences();
  const client = clientJobLists(plan, pages);
  const additions = plan.additions ?? [];
  const gscList = [
    ...gscJobList(plan, keywords),
    ...additions.flatMap((a) => (a.gsc ? gscAdditionJobs(a.gsc, keywords.map((k) => k.key)) : [])),
    ...client.gsc,
    ...keywordPageJobList(plan, keywords),
  ];
  const ga4List = [...ga4JobList(plan, pages), ...additions.flatMap((a) => (a.ga4 ? ga4AdditionJobs(a.ga4, pages) : [])), ...client.ga4];
  if (plan.client) console.log(`Client definitions: ${client.ga4.length} GA4 reports in about ${Math.ceil(client.ga4.length / 5)} requests, ${client.gsc.length} Search Console queries`);
  if (plan.backfillFrom) console.log(`Backfill from ${plan.backfillFrom}`);
  console.log(`GSC ${plan.gsc.start} to ${plan.gsc.end} (Pacific): ${gscList.length} jobs`);
  console.log(
    `GA4 ${plan.ga4.start} to ${plan.ga4.end} (Asia/Calcutta): ${ga4List.length + 1} reports, about ${Math.ceil(ga4List.length / 5) + 1} requests if unsampled`,
  );
  if (args.has("--plan")) {
    const missing = {
      gsc: gscList.filter((job) => !loadCheckpoint(job.id, { siteUrl, ...job })).length,
      ga4: ga4List.filter((job) => !loadCheckpoint(job.id, { property, ...job })).length,
    };
    console.log(`Still to fetch: ${missing.gsc} Search Console jobs and ${missing.ga4} GA4 reports. The rest is already saved.`);
    return;
  }

  if (!args.has("--ga4-only")) {
    let cached = 0;
    let next = 0;
    const worker = async () => {
      while (next < gscList.length) {
        const job = gscList[next++];
        const fetched = await fetchGsc(gsc, siteUrl, job);
        if (fetched.cached) cached += 1;
        else console.log(`  ${job.id}: ${fetched.result.returned} rows, kept ${fetched.result.rows.length}`);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    console.log(`GSC done: ${gscList.length} jobs, ${cached} from checkpoints.`);
  }

  if (!args.has("--gsc-only")) {
    if (args.has("--check-compatibility")) {
      for (const job of ga4JobsForCompatibility(ga4List)) {
        const { data } = await request("ga4", `compatibility ${job.id}`, () =>
          ga4.properties.checkCompatibility({
            property,
            requestBody: {
              dimensions: [...new Set([...job.dimensions, ...job.filters.map((f) => f.field)])].map((name) => ({ name })),
              metrics: [{ name: job.metric }],
              compatibilityFilter: "INCOMPATIBLE",
            },
          }),
        );
        const bad = [
          ...(data.dimensionCompatibilities ?? []).map((d) => d.dimensionMetadata?.apiName),
          ...(data.metricCompatibilities ?? []).map((m) => m.metricMetadata?.apiName),
        ].filter((name) => [...job.dimensions, job.metric, ...job.filters.map((f) => f.field)].includes(name!));
        console.log(`  ${job.id}: ${bad.length ? `INCOMPATIBLE ${bad.join(", ")}` : "compatible"}`);
        if (bad.length) throw new Error(`${job.id} is not a valid GA4 combination.`);
      }
    }
    const discovery = await fetchGa4(ga4, property, [aiDiscoveryJob(plan.ga4.start, plan.ga4.end)]);
    if (args.has("--discover")) {
      const { rows, flags } = discovery.get("ga4/ai-discovery")!;
      console.log("AI-like sources", JSON.stringify(flags));
      for (const row of rows.sort((a, b) => b.v - a.v)) console.log(`  ${row.v}\t${row.d.join(" | ")}`);
      return;
    }
    // Two lanes: GA4 allows ten reports at once, and each request holds five.
    const lanes = [0, 1].map((lane) => ga4List.filter((_, i) => Math.floor(i / 5) % 2 === lane));
    const results = new Map((await Promise.all(lanes.map((jobs) => fetchGa4(ga4, property, jobs)))).flatMap((m) => [...m]));
    for (const [id, r] of results) {
      const flags = Object.entries(r.flags).filter(([, on]) => on).map(([name]) => name);
      console.log(`  ${id}: ${r.rows.length} rows, ${r.parts} part(s)${flags.length ? `, FLAGS ${flags.join(",")}` : ""}`);
    }
    console.log("GA4 done.");
    if (requestsMade() > 0 && !args.has("--ga4-only")) updateStatus({ lastExtraction: new Date().toISOString() });
  }
});
