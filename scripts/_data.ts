import type { analyticsdata_v1beta } from "@googleapis/analyticsdata";
import { requireEnv } from "../src/lib/env";
import type { Inputs } from "../src/lib/pipeline/build";
import type { Table } from "../src/lib/pipeline/datasets";
import { type ClientSpans, clientGa4Plan, clientGscJobs } from "../src/lib/pipeline/client";
import { fetchGa4, type Ga4Result, type GscResult, orFlags } from "../src/lib/pipeline/fetch";
import {
  ga4AdditionJobs,
  ga4BackfillJobs,
  type Ga4Job,
  ga4Jobs,
  ga4SunSatJobs,
  gscAdditionJobs,
  gscBackfillJobs,
  type GscJob,
  gscJobs,
  overlayGa4,
  overlayGsc,
  type Range,
  seriesOf,
} from "../src/lib/pipeline/jobs";
import { type KeywordPageInputs, keywordPageJobs, pageKeywordKeys } from "../src/lib/pipeline/keyword-pages";
import { type Checkpoint, loadCheckpoint, readJson, signatureOf, writeJson } from "../src/lib/pipeline/store";
import type { TrackedKeyword } from "../src/lib/references";

export const PLAN_FILE = "data/state/plan.json";
export const VALIDATION_FILE = "data/state/validation.json";
export const BUILD_FILE = "data/datasets/tables.json";

export type Plan = {
  createdAt: string;
  gsc: { start: string; end: string };
  ga4: { start: string; end: string };
  /** First date of history added before the main range. */
  backfillFrom?: string;
  /** Later weekly collections, oldest first. Each replaces the periods it covers. */
  additions?: { gsc: Range | null; ga4: Range | null }[];
  /** Collections of the client's own definitions. The first one is the whole history. */
  client?: ClientSpans;
  /** Collections of keyword and page detail. The first one is the whole history. */
  keywordPages?: Range[];
};
export type Build = { builtAt: string; hash: string; tables: Table[] };
export type Validation = { hash: string; ok: boolean };

export function readPlan(): Plan {
  const plan = readJson<Plan>(PLAN_FILE);
  if (!plan) throw new Error('No extraction plan. Run "npm run extract" first.');
  return plan;
}

export function readReferences(): { keywords: TrackedKeyword[]; pages: string[] } {
  const keywords = readJson<TrackedKeyword[]>("data/reference/keywords.json");
  const pages = readJson<string[]>("data/reference/pages.json");
  if (!keywords || !pages) throw new Error('Reference lists are missing. Run "npm run extract:references".');
  return { keywords, pages };
}

export function gscJobList(plan: Plan, keywords: TrackedKeyword[]): GscJob[] {
  const keys = keywords.map((k) => k.key);
  return [
    ...(plan.backfillFrom ? gscBackfillJobs(plan.backfillFrom, plan.gsc, keys) : []),
    ...gscJobs(plan.gsc.start, plan.gsc.end, keys),
  ];
}

export function ga4JobList(plan: Plan, pages: string[]): Ga4Job[] {
  return [
    ...(plan.backfillFrom ? ga4BackfillJobs(plan.backfillFrom, plan.ga4, pages) : []),
    ...ga4Jobs(plan.ga4.start, plan.ga4.end, pages),
    ...ga4SunSatJobs(plan.backfillFrom ?? plan.ga4.start, plan.ga4.end, pages),
  ];
}

/** The dates covered once later collections are included. */
export function planRange(plan: Plan): Inputs["range"] {
  const last = (source: "gsc" | "ga4") => plan.additions?.findLast((a) => a[source])?.[source]?.end ?? plan[source].end;
  return {
    gsc: { start: plan.backfillFrom ?? plan.gsc.start, end: last("gsc") },
    ga4: { start: plan.backfillFrom ?? plan.ga4.start, end: last("ga4") },
  };
}

export function clientJobLists(plan: Plan, pages: string[]): { gsc: GscJob[]; ga4: Ga4Job[] } {
  const spans = plan.client;
  if (!spans) return { gsc: [], ga4: [] };
  return {
    gsc: spans.gsc.flatMap(clientGscJobs),
    ga4: spans.ga4.flatMap((span) => clientGa4Plan(span, spans.ga4[0].start, pages).map((p) => p.job)),
  };
}

export const keywordPageJobList = (plan: Plan, keywords: TrackedKeyword[]): GscJob[] => {
  const keys = pageKeywordKeys(keywords);
  return (plan.keywordPages ?? []).flatMap((span) => keywordPageJobs(span, keys));
};

/** Everything the build needs, from checkpoints only. Fails if any job is unfinished. */
export async function loadInputs(): Promise<Inputs> {
  const plan = readPlan();
  const { keywords, pages } = readReferences();
  const siteUrl = requireEnv("GSC_PROPERTY");
  const property = `properties/${requireEnv("GA4_PROPERTY_ID")}`;
  const gsc = new Map<string, GscResult>();
  const savedGsc = (job: GscJob): Checkpoint<GscResult> => {
    const saved: Checkpoint<GscResult> | null = loadCheckpoint(job.id, { siteUrl, ...job });
    if (!saved) throw new Error(`${job.id} is not retrieved yet. Run "npm run extract".`);
    return saved;
  };
  for (const job of gscJobList(plan, keywords)) {
    const saved = savedGsc(job);
    const id = seriesOf(job.id);
    const earlier = gsc.get(id);
    gsc.set(
      id,
      earlier
        ? { rows: [...earlier.rows, ...saved.result.rows], returned: earlier.returned + saved.result.returned }
        : saved.result,
    );
  }
  const offline = {
    properties: {
      batchRunReports: () => {
        throw new Error('Some GA4 reports are not retrieved yet. Run "npm run extract".');
      },
    },
  } as unknown as analyticsdata_v1beta.Analyticsdata;
  const ga4: Inputs["ga4"] = new Map();
  for (const [jobId, result] of await fetchGa4(offline, property, ga4JobList(plan, pages))) {
    const id = seriesOf(jobId);
    const earlier = ga4.get(id);
    ga4.set(id, earlier ? { ...result, rows: [...earlier.rows, ...result.rows], flags: orFlags(earlier.flags, result.flags) } : result);
  }
  for (const added of plan.additions ?? []) {
    if (added.gsc) {
      for (const job of gscAdditionJobs(added.gsc, keywords.map((k) => k.key))) {
        const id = seriesOf(job.id);
        const { result } = savedGsc(job);
        // Keyword chunks are named by their first date, so older ones must drop the dates covered again.
        if (id.startsWith("gsc/keywords-")) {
          for (const [other, r] of gsc) {
            if (other.startsWith("gsc/keywords-") && other !== id && other.endsWith(id.slice(id.lastIndexOf("-")))) {
              gsc.set(other, { ...r, rows: r.rows.filter((x) => x.keys[0] < job.start || x.keys[0] > job.end) });
            }
          }
        }
        gsc.set(id, { ...result, rows: overlayGsc(job, gsc.get(id)?.rows ?? [], result.rows) });
      }
    }
    if (added.ga4) {
      const jobs = ga4AdditionJobs(added.ga4, pages);
      const results = await fetchGa4(offline, property, jobs);
      for (const job of jobs) {
        const id = seriesOf(job.id);
        const result = results.get(job.id)!;
        ga4.set(id, { ...result, rows: overlayGa4(job, ga4.get(id)?.rows ?? [], result.rows) });
      }
    }
  }
  const lists = clientJobLists(plan, pages);
  const client = plan.client && {
    spans: plan.client,
    gsc: new Map(lists.gsc.map((job) => [job.id, savedGsc(job).result])),
    ga4: (await fetchGa4(offline, property, lists.ga4)) as Map<string, Ga4Result>,
  };
  const keywordPages: KeywordPageInputs | undefined = plan.keywordPages && {
    spans: plan.keywordPages,
    gsc: new Map(keywordPageJobList(plan, keywords).map((job) => [job.id, savedGsc(job).result])),
  };
  return { gsc, ga4, range: planRange(plan), keywords, pages, client, keywordPages };
}

export function buildHash(tables: Table[]): string {
  return signatureOf(tables);
}

/** Facts the dashboard shows on its settings page. Never holds tokens, IDs or email addresses. */
export type Status = { authorizedAt?: string; lastExtraction?: string; lastPublication?: string };
const STATUS_FILE = "data/state/status.json";

export const readStatus = (): Status => readJson<Status>(STATUS_FILE) ?? {};
export const updateStatus = (patch: Status): void => writeJson(STATUS_FILE, { ...readStatus(), ...patch });
