import { analyticsdata } from "@googleapis/analyticsdata";
import { searchconsole } from "@googleapis/searchconsole";
import { addDays } from "../src/lib/dates";
import { requireEnv } from "../src/lib/env";
import { getReadClient } from "../src/lib/google/oauth";
import { aggregateGsc, type Num } from "../src/lib/metrics";
import { header } from "../src/lib/pipeline/datasets";
import { fetchGa4, fetchGsc } from "../src/lib/pipeline/fetch";
import { ga4Jobs, type GscJob, gscJobs, landingPageKey } from "../src/lib/pipeline/jobs";
import { readJson } from "../src/lib/pipeline/store";
import { keywordKey } from "../src/lib/references";
import { type Build, BUILD_FILE, readPlan, readReferences } from "./_data";
import { run } from "./_shared";

type Sheets = Record<string, string[][]>;
const close = (a: Num, b: Num, tolerance: number) => a !== null && b !== null && Math.abs(a - b) <= tolerance;

/** Spot checks: stored data against fresh whole-period API answers and against the client's reports. */
run(async () => {
  const plan = readPlan();
  const { keywords, pages } = readReferences();
  const build = readJson<Build>(BUILD_FILE)!;
  const rows = (name: string) => build.tables.find((t) => t.name === name)!.rows;
  const siteUrl = requireEnv("GSC_PROPERTY");
  const property = `properties/${requireEnv("GA4_PROPERTY_ID")}`;
  const auth = await getReadClient();
  const gsc = searchconsole({ version: "v1", auth, retry: false });
  const ga4 = analyticsdata({ version: "v1beta", auth, retry: false });

  // 1. Search Console: aggregated daily rows against one direct whole-period query.
  const samples: [string, string][] = [["2025-10-06", "2025-10-12"], ["2026-05-01", "2026-05-31"], ["2026-12-21", "2026-12-27"]];
  const base = gscJobs(plan.gsc.start, plan.gsc.end, keywords.map((k) => k.key));
  const direct: GscJob[] = samples.flatMap(([start, end]) => [
    ...["india-all", "worldwide-branded"].map((s) => ({
      ...base.find((j) => j.id === `gsc/daily-${s}`)!, id: `verify/gsc-${s}-${start}`, start, end, dimensions: [],
    })),
    { ...base.find((j) => /keywords-.*-1$/.test(j.id))!, id: `verify/gsc-keywords-${start}`, start, end, dimensions: ["query"] },
  ]);
  const answers = await Promise.all(direct.map((job) => fetchGsc(gsc, siteUrl, job)));
  const gscReport = direct.map((job, i) => {
    const got = answers[i].result.rows;
    const inside = (r: unknown[]) => String(r[0]) >= job.start && String(r[0]) <= job.end;
    const total = (list: unknown[][]) =>
      aggregateGsc(list.map((r) => ({ clicks: Number(r[3]), impressions: Number(r[4]), position: r[5] as Num })));
    if (job.dimensions.length === 0) {
      const [geography, segment] = job.id.replace("verify/gsc-", "").split("-");
      const ours = total(rows("gsc_daily").filter((r) => inside(r) && r[1] === geography && r[2] === segment));
      const [api] = got;
      return {
        check: job.id.replace("verify/", ""),
        stored: `${ours.clicks} / ${ours.impressions} / ${ours.position!.toFixed(2)}`,
        api: `${api.clicks} / ${api.impressions} / ${api.position.toFixed(2)}`,
        match: ours.clicks === api.clicks && ours.impressions === api.impressions && close(ours.position, api.position, 0.01),
      };
    }
    const daily = new Map<string, unknown[][]>();
    for (const r of rows("keyword_daily")) if (inside(r)) daily.set(String(r[2]), [...(daily.get(String(r[2])) ?? []), r]);
    const same = got.filter((a) => {
      const o = total(daily.get(a.keys[0]) ?? []);
      return o.clicks === a.clicks && o.impressions === a.impressions && close(o.position, a.position, 0.01);
    }).length;
    return { check: job.id.replace("verify/", ""), stored: `${same} keywords equal`, api: `${got.length} keywords`, match: same === got.length };
  });
  console.log("\nSearch Console: stored daily rows, aggregated, against direct queries (clicks / impressions / position)");
  console.table(gscReport);

  // 2. GA4: week and month dimensions against the same dates asked for directly.
  const jobs = ga4Jobs(plan.ga4.start, plan.ga4.end, pages);
  const pick = (id: string, start: string, end: string, name = id) => {
    const job = jobs.find((j) => j.id === `ga4/${id}`)!;
    return { ...job, id: `verify/ga4-${name}-${start}`, grain: "none" as const, start, end, dimensions: job.dimensions.slice(1) };
  };
  const refPages = readJson<Sheets>("data/reference/report-values-pages.json")!.Pages;
  const refKeywords = readJson<Sheets>("data/reference/report-values-keywords.json")!;
  const refDates = refPages[2].slice(2, 12).map((label) => {
    const date = new Date(`${label} 2026 UTC`).toISOString().slice(0, 10);
    return { label, end: date, start: addDays(date, -6) };
  });
  const pageDates = [refDates[0], refDates[5], refDates[9]];
  const ga4Direct = [
    pick("total-week", "2025-10-06", "2025-10-12"),
    pick("channels-week", "2026-12-21", "2026-12-27"),
    pick("total-month", "2026-05-01", "2026-05-31"),
    pick("page-users-week", "2026-12-21", "2026-12-27"),
    pick("ai-total-month", "2026-11-01", "2026-11-30"),
    ...pageDates.map((d) => pick("page-users-week", d.start, d.end, "reference-pages")),
    ...refDates.map((d) => pick("chatgpt-users-week", d.start, d.end, "reference-chatgpt")),
  ];
  const ga4Answers = await fetchGa4(ga4, property, ga4Direct);
  const get = (id: string) => ga4Answers.get(`verify/ga4-${id}`)!.rows;
  const stored = new Map(rows("ga4_period").map((r) => [[r[0], r[1], r[5], r[6], r[7]].join("|"), Number(r[8])]));
  const pair = (check: string, ours: number | undefined, api: number) => ({ check, stored: ours, api, match: ours === api });
  const last = get("page-users-week-2026-12-21");
  const channels = get("channels-week-2026-12-21");
  console.log("\nGA4: stored period values against direct date-range reports");
  console.table([
    pair("total sessions, week 2025-10-06", stored.get("week|2025-10-06|traffic|total|sessions"), get("total-week-2025-10-06")[0].v),
    pair("organic sessions, week 2026-12-21", stored.get("week|2026-12-21|traffic|organic_search|sessions"), channels.find((r) => r.d[0] !== "Direct")!.v),
    pair("total sessions, May 2026", stored.get("month|2026-05-01|traffic|total|sessions"), get("total-month-2026-05-01")[0].v),
    pair("AI sessions, November 2026", stored.get("month|2026-11-01|ai|all_platforms|sessions"), get("ai-total-month-2026-11-01")[0].v),
    pair(
      "pages with equal legacy users, week 2026-12-21",
      last.filter((r) => pages.some((p) => landingPageKey(p) === landingPageKey(r.d[0]) &&
        stored.get(`week|2026-12-21|selected_page|${p}|first_visit_organic_users`) === r.v)).length,
      last.length,
    ),
  ]);

  // 3. Client reports. These use their own seven-day windows, so they are recomputed for those dates.
  console.log("\nLegacy ChatGPT users against the ChatGPT report (Total ChatGPT Traffic)");
  const refChatgpt = refKeywords.ChatGPT[3].slice(2, 12).map(Number);
  console.table(refDates.map((d, i) => {
    const ours = get(`reference-chatgpt-${d.start}`)[0]?.v ?? 0;
    return { week_ending: d.end, report: refChatgpt[i], ours, difference: ours - refChatgpt[i] };
  }));

  console.log("\nLegacy organic users against the Pages report (26 selected pages)");
  console.table(pageDates.map((d) => {
    const column = refPages[2].indexOf(d.label);
    const api = new Map(get(`reference-pages-${d.start}`).map((r) => [landingPageKey(r.d[0]), r.v]));
    const compared = pages.map((p) => {
      const ref = refPages.find((r) => r[1]?.trim() === p)!;
      return { ref: Number(ref[column] || 0), ours: api.get(landingPageKey(p)) ?? 0 };
    });
    return {
      week_ending: d.end,
      exact: compared.filter((x) => x.ref === x.ours).length,
      within_2: compared.filter((x) => Math.abs(x.ref - x.ours) <= 2).length,
      report_sum: compared.reduce((a, x) => a + x.ref, 0),
      our_sum: compared.reduce((a, x) => a + x.ours, 0),
    };
  }));

  // Keyword positions come from stored daily rows; no further requests are needed.
  const byKeyword = new Map<string, unknown[][]>();
  for (const r of rows("keyword_daily")) byKeyword.set(String(r[2]), [...(byKeyword.get(String(r[2])) ?? []), r]);
  const position = (key: string, start: string, end: string) =>
    aggregateGsc((byKeyword.get(key) ?? []).filter((r) => String(r[0]) >= start && String(r[0]) <= end)
      .map((r) => ({ clicks: Number(r[3]), impressions: Number(r[4]), position: r[5] as Num })));
  const compare = (list: string[][], column: number, keywordColumn: number, start: string, end: string) => {
    let within1 = 0, bothMissing = 0, onlyReport = 0, onlyOurs = 0, compared = 0, impressionsEqual = 0, impressions = 0;
    for (const r of list) {
      const text = String(r[column] ?? "").replace(/,/g, "");
      if (text === "" || !r[keywordColumn]) continue;
      const ours = position(keywordKey(r[keywordColumn]), start, end);
      const missing = Number(text) >= 101;
      if (missing && ours.position === null) bothMissing += 1;
      else if (missing) onlyOurs += 1;
      else if (ours.position === null) onlyReport += 1;
      else {
        compared += 1;
        if (Math.abs(ours.position - Number(text)) <= 1) within1 += 1;
        const reported = String(r[column + 1] ?? "").replace(/,/g, "");
        if (/^\d+$/.test(reported)) {
          impressions += 1;
          if (Number(reported) === ours.impressions) impressionsEqual += 1;
        }
      }
    }
    return { compared, within1, bothMissing, onlyReport, onlyOurs, impressions, impressionsEqual };
  };
  console.log("\nTargeted keyword positions against the client report (7 days ending on the column date)");
  const targeted = refKeywords["Targeted KWs GSC"];
  console.table(targeted[9].slice(6, 19).filter((l) => /-\d+$/.test(l)).map((label) => {
    const end = new Date(`${label.replace("-", " ")} 2026 UTC`).toISOString().slice(0, 10);
    const c = compare(targeted.slice(10), targeted[9].indexOf(label), 1, addDays(end, -6), end);
    return { column: label, both_have_data: c.compared, within_1: c.within1, both_missing: c.bothMissing, only_report: c.onlyReport, only_ours: c.onlyOurs };
  }));
  console.log("\nCategory keyword positions against the client reports (calendar month)");
  const months = { "Oct-25": "2025-10", "Jan-26": "2026-01", "Apr-26": "2026-04", "Jul-26": "2026-07", "Aug-26": "2026-08" };
  console.table(Object.entries(months).flatMap(([label, month]) =>
    ["Cloud Telephony (GSC)", "AI Voice Agents (GSC)", "Dialer (GSC)", "Contact center (GSC)"].map((tab) => {
      const sheet = refKeywords[tab];
      const c = compare(sheet.slice(10), sheet[9].indexOf(label), 1, `${month}-01`, `${month}-31`);
      return { month: label, tab, both_have_data: c.compared, within_1: c.within1, both_missing: c.bothMissing, only_report: c.onlyReport, only_ours: c.onlyOurs, impressions_equal: `${c.impressionsEqual}/${c.impressions}` };
    })));
  if (header("keyword_daily")[2] !== "keyword") throw new Error("Column order changed; update this script.");
  if (gscReport.some((r) => !r.match)) throw new Error("Stored Search Console data differs from a direct query.");
});
