import type { analyticsdata_v1beta } from "@googleapis/analyticsdata";
import type { searchconsole_v1 } from "@googleapis/searchconsole";
import type { Ga4Filter, Ga4Job, GscJob } from "./jobs";
import { splitJob } from "./jobs";
import { request } from "./retry";
import { loadCheckpoint, saveCheckpoint } from "./store";

export type GscRow = { keys: string[]; clicks: number; impressions: number; position: number };
export type GscResult = { rows: GscRow[]; returned: number };
export type Ga4Flags = { sampled: boolean; thresholded: boolean; otherRow: boolean };
export type Ga4Result = { rows: { d: string[]; v: number }[]; flags: Ga4Flags; parts: number };

export function orFlags(a: Ga4Flags, b: Ga4Flags): Ga4Flags {
  return {
    sampled: a.sampled || b.sampled,
    thresholded: a.thresholded || b.thresholded,
    otherRow: a.otherRow || b.otherRow,
  };
}

const GSC_PAGE = 25_000;
const GA4_PAGE = 100_000;
const TIMEOUT = { timeout: 90_000 };

/** Clicks first, then impressions, then name, so ties are always cut the same way. */
export function rankRows(rows: GscRow[], top: number): GscRow[] {
  return [...rows]
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.impressions - a.impressions ||
        (a.keys[0] < b.keys[0] ? -1 : a.keys[0] > b.keys[0] ? 1 : 0),
    )
    .slice(0, top);
}

export async function fetchGsc(
  gsc: searchconsole_v1.Searchconsole,
  siteUrl: string,
  job: GscJob,
): Promise<{ result: GscResult; cached: boolean }> {
  const saved = loadCheckpoint<GscResult>(job.id, { siteUrl, ...job });
  if (saved) return { result: saved.result, cached: true };

  const rows: GscRow[] = [];
  for (let startRow = 0; ; startRow += GSC_PAGE) {
    const { data } = await request("gsc", job.id, () =>
      gsc.searchanalytics.query(
        {
          siteUrl,
          requestBody: {
            startDate: job.start,
            endDate: job.end,
            dimensions: job.dimensions,
            type: "web",
            rowLimit: GSC_PAGE,
            startRow,
            dataState: "final",
            ...(job.filters.length ? { dimensionFilterGroups: [{ filters: job.filters }] } : {}),
          },
        },
        TIMEOUT,
      ),
    );
    const page = data.rows ?? [];
    for (const row of page) {
      rows.push({
        keys: row.keys!,
        clicks: row.clicks ?? 0,
        impressions: row.impressions ?? 0,
        position: row.position!,
      });
    }
    if (page.length < GSC_PAGE || job.keepTop) break;
  }
  const result = { rows: job.keepTop ? rankRows(rows, job.keepTop) : rows, returned: rows.length };
  saveCheckpoint(job.id, { siteUrl, ...job }, result);
  return { result, cached: false };
}

function ga4Filter({ field, regex, values, exact, contains, caseSensitive = false, not }: Ga4Filter): analyticsdata_v1beta.Schema$FilterExpression {
  const text = (matchType: string, value: string) => ({ stringFilter: { matchType, value, caseSensitive } });
  const expression = {
    filter: {
      fieldName: field,
      ...(regex !== undefined
        ? text("PARTIAL_REGEXP", regex)
        : exact !== undefined
          ? text("EXACT", exact)
          : contains !== undefined
            ? text("CONTAINS", contains)
            : { inListFilter: { values, caseSensitive: true } }),
    },
  };
  return not ? { notExpression: expression } : expression;
}

/** Names a date range in a request, so its rows can be told apart. */
export const windowName = ({ start, end }: { start: string; end: string }) => `${start}_${end}`;

export function ga4Request(job: Ga4Job, offset = 0): analyticsdata_v1beta.Schema$RunReportRequest {
  return {
    dateRanges: job.windows
      ? job.windows.map((w) => ({ startDate: w.start, endDate: w.end, name: windowName(w) }))
      : [{ startDate: job.start, endDate: job.end }],
    dimensions: job.dimensions.map((name) => ({ name })),
    metrics: [{ name: job.metric }],
    ...(job.filters.length
      ? { dimensionFilter: { andGroup: { expressions: job.filters.map(ga4Filter) } } }
      : {}),
    // A stable order is needed for paging.
    orderBys: job.dimensions.map((dimensionName) => ({ dimension: { dimensionName } })),
    limit: String(GA4_PAGE),
    offset: String(offset),
    returnPropertyQuota: true,
  };
}

/** Runs reports five to a request. Sampled reports are split into shorter ranges and rerun. */
export async function fetchGa4(
  ga4: analyticsdata_v1beta.Analyticsdata,
  property: string,
  jobs: Ga4Job[],
): Promise<Map<string, Ga4Result>> {
  const done = new Map<string, Ga4Result>();
  const splits = new Map<string, [string, string]>();
  let queue: Ga4Job[] = [];
  const add = (job: Ga4Job) => {
    const saved = loadCheckpoint<Ga4Result | { split: true }>(job.id, { property, ...job });
    if (!saved) queue.push(job);
    else if ("split" in saved.result) divide(job);
    else done.set(job.id, saved.result);
  };
  const divide = (job: Ga4Job): boolean => {
    const halves = splitJob(job);
    if (!halves) return false;
    splits.set(job.id, [halves[0].id, halves[1].id]);
    halves.forEach(add);
    return true;
  };
  jobs.forEach(add);

  while (queue.length > 0) {
    const batch = queue.slice(0, 5);
    queue = queue.slice(5);
    const label = `ga4/batch[${batch.map((j) => j.id.replace("ga4/", "")).join(",")}]`;
    const { data } = await request("ga4", label, () =>
      ga4.properties.batchRunReports({ property, requestBody: { requests: batch.map((j) => ga4Request(j)) } }, TIMEOUT),
    );
    for (const [i, job] of batch.entries()) {
      const report = data.reports![i];
      const rows = [...(report.rows ?? [])];
      while (rows.length < (report.rowCount ?? 0)) {
        const { data: next } = await request("ga4", job.id, () =>
          ga4.properties.runReport({ property, requestBody: ga4Request(job, rows.length) }, TIMEOUT),
        );
        if (!next.rows?.length) throw new Error(`${job.id}: paging stopped before the reported row count.`);
        rows.push(...next.rows);
      }
      const meta = report.metadata;
      const flags: Ga4Flags = {
        sampled: Boolean(meta?.samplingMetadatas?.length),
        thresholded: Boolean(meta?.subjectToThresholding),
        otherRow: Boolean(meta?.dataLossFromOtherRow),
      };
      if ((flags.sampled || flags.otherRow) && splitJob(job)) {
        console.log(`  ${job.id}: ${flags.sampled ? "sampled" : "has an (other) row"}, splitting the range`);
        saveCheckpoint(job.id, { property, ...job }, { split: true });
        divide(job);
        continue;
      }
      const result: Ga4Result = {
        rows: rows.map((r) => ({
          d: (r.dimensionValues ?? []).map((x) => x.value!),
          v: Number(r.metricValues![0].value),
        })),
        flags,
        parts: 1,
      };
      saveCheckpoint(job.id, { property, ...job }, result);
      done.set(job.id, result);
    }
    const quota = data.reports?.at(-1)?.propertyQuota;
    console.log(
      `  GA4 ${done.size} reports ready, ${queue.length} queued; tokens left today ${quota?.tokensPerDay?.remaining ?? "?"}`,
    );
  }

  const assemble = (id: string): Ga4Result => {
    const halves = splits.get(id);
    if (!halves) return done.get(id)!;
    const [a, b] = halves.map(assemble);
    return {
      rows: [...a.rows, ...b.rows],
      flags: orFlags(a.flags, b.flags),
      parts: a.parts + b.parts,
    };
  };
  return new Map(jobs.map((job) => [job.id, assemble(job.id)]));
}
