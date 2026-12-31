import { createHash } from "node:crypto";
import type { analyticsdata_v1beta } from "@googleapis/analyticsdata";
import { COUNTRIES, type Geography } from "../client-metrics";
import { addDays } from "../dates";
import type { Num } from "../metrics";
import { families, type Family, type Part, partsOf } from "../pipeline/client";
import { ga4Request, windowName } from "../pipeline/fetch";
import type { Ga4Job, Range } from "../pipeline/jobs";

/**
 * Exact GA4 totals for periods the snapshot does not hold. People cannot be added up from days, so each
 * period has to be asked for. Requests are built from the pipeline's own report families, never from
 * anything the browser sends. Storage and Google access come in as adapters, so a host without a file
 * system or a local sign-in replaces those two and nothing here.
 */
export const EXACT_DEFINITIONS = ["acquisition_users", "organic_section_users", "ai_users", "selected_page_users"] as const;
export type ExactDefinition = (typeof EXACT_DEFINITIONS)[number];

/** One report family, one country group and one period: the smallest thing saved. */
export type Unit = { family: Family; part: Part; dates: Range };
export type Saved = {
  key: string;
  definition: string;
  family: string;
  part: string;
  start: string;
  end: string;
  retrievedAt: string;
  /** Every covered country and item has a row, so a zero here is confirmed. */
  values: [geography: Geography, item: string, value: number][];
};

export type PeriodStore = { get(key: string): Promise<Saved | null>; put(saved: Saved): Promise<void> };
export type RunReports = (requests: analyticsdata_v1beta.Schema$RunReportRequest[], label: string) => Promise<analyticsdata_v1beta.Schema$RunReportResponse[]>;

/** signin: Google access must be renewed. rejected: the answer failed a check, or Google refused the request. */
export type Problem = "signin" | "quota" | "network" | "rejected";
export class RetrievalError extends Error {
  constructor(
    readonly problem: Problem,
    detail: string,
  ) {
    super(detail);
  }
}

/** GA4 can still revise recent days. The weekly extraction re-reads seven days for the same reason. */
export const SETTLE_DAYS = 8;
export const RECENT_HOURS = 12;
/** After a failure, how long to wait before asking Google again. A rejected answer pauses its own period only. */
const PAUSE_MS: Record<Problem, number> = { signin: 60_000, quota: 10 * 60_000, network: 15_000, rejected: 5 * 60_000 };
const MEMORY_LIMIT = 500;
const [WINDOWS_PER_REPORT, REPORTS_PER_REQUEST] = [4, 5];
const FORMAT = 1;

export const isSettled = (end: string, now: number) => now >= Date.parse(`${addDays(end, SETTLE_DAYS)}T00:00:00Z`);

export function unitsFor(pages: string[], definition: ExactDefinition, geographies: readonly Geography[], periods: Range[]): Unit[] {
  if (!EXACT_DEFINITIONS.includes(definition)) throw new Error("That metric cannot be requested.");
  return families(pages)
    .filter((family) => family.definition === definition)
    .flatMap((family) =>
      partsOf(family)
        .filter((part) => part.covers.some((g) => geographies.includes(g)))
        .flatMap((part) => periods.map(({ start, end }) => ({ family, part, dates: { start, end } }))),
    );
}

const filtersOf = ({ family, part }: Unit) => [...family.filters, ...(part.filter ? [part.filter] : [])];
const dimensionsOf = ({ family, part }: Unit) => [...(part.dimension ? ["country"] : []), ...family.dimensions];

/**
 * Property, dates, country group, metric definition and every filter. A recent period also carries the
 * snapshot version, so new data replaces it, and once it settles its key changes and it is asked for one last time.
 */
export function keyOf(property: string, unit: Unit, version: string, now: number): string {
  const { family, part, dates } = unit;
  const freshness = isSettled(dates.end, now) ? "settled" : `recent-${version}`;
  const identity = [FORMAT, property, dates.start, dates.end, part.id, part.covers, family.definition, family.id, "totalUsers", dimensionsOf(unit), filtersOf(unit), freshness];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 32);
}

/** Reads one report into a full set of values per period. Anything unexpected stops it from being saved. */
export function readReport(units: Unit[], report: analyticsdata_v1beta.Schema$RunReportResponse, pages: string[]): Saved["values"][] {
  const [{ family, part }] = units;
  const fail = (why: string): never => {
    throw new RetrievalError("rejected", `${family.id}/${part.id}: ${why}`);
  };
  const { metadata, rows = [], rowCount } = report;
  if (metadata?.samplingMetadatas?.length) fail("the report is sampled");
  if (metadata?.subjectToThresholding) fail("small values are withheld");
  if (metadata?.dataLossFromOtherRow) fail("rows were merged into (other)");
  // GA4 counts a row once however many date ranges it has values for, so there can be more rows than this.
  if (rows.length < (rowCount ?? 0) || rows.length > (rowCount ?? 0) * units.length) fail("the report is not complete");

  const items = family.items.length ? family.items : pages;
  const found = new Map(units.map((u) => [windowName(u.dates), new Map(part.covers.flatMap((g) => items.map((i): [string, number] => [`${g}|${i}`, 0])))]));
  for (const row of rows) {
    const d = (row.dimensionValues ?? []).map((v) => v.value ?? "");
    // GA4 names the range only when a report holds more than one.
    const period = found.get(units.length === 1 ? windowName(units[0].dates) : (d.pop() ?? ""));
    const geography = part.dimension ? COUNTRIES[d.shift() ?? ""] : part.covers[0];
    const item = family.itemOf(d);
    const value = Number(row.metricValues?.[0]?.value);
    if (!period || !geography || item === null || !period.has(`${geography}|${item}`)) fail("a row was not asked for");
    if (!Number.isSafeInteger(value) || value < 0) fail("a value is not a count");
    const key = `${geography}|${item}`;
    period!.set(key, period!.get(key)! + value);
  }
  return units.map((u) =>
    [...found.get(windowName(u.dates))!].map(([key, value]) => {
      const cut = key.indexOf("|");
      return [key.slice(0, cut) as Geography, key.slice(cut + 1), value];
    }),
  );
}

/**
 * A period can hold no fewer people than its busiest day and no more than all its days together. GA4 estimates
 * large counts, which moved stored totals by up to 1.3%, so there is a little room on both sides.
 */
export function implausible(values: Saved["values"], dates: Range, day: (geography: string, item: string, date: string) => Num): string | null {
  for (const [geography, item, value] of values) {
    let [sum, most, whole] = [0, 0, true];
    for (let d = dates.start; d <= dates.end; d = addDays(d, 1)) {
      const people = day(geography, item, d);
      if (people === null) whole = false;
      sum += people ?? 0;
      most = Math.max(most, people ?? 0);
    }
    if (value < most * 0.95 - 10) return `${geography} ${item} is below its busiest day`;
    if (whole && value > sum * 1.05 + 10) return `${geography} ${item} is above all its days together`;
  }
  return null;
}

/** Compares a new answer with daily figures already validated. Returns what is wrong, if anything. */
export type Check = (unit: Unit, values: Saved["values"]) => string | null;
type Deps = {
  property: () => string;
  pages: string[];
  store: PeriodStore;
  run: RunReports;
  now?: () => number;
  log?: (message: string) => void;
  /** Workers forbid one request waiting for another's work, so there each visitor asks for themselves. */
  separateRequests?: boolean;
};
export type Retrieved = { found: Saved[]; problem: Problem | null; /** When Google could not be reached and an expired result is used instead. */ olderThan: string | null };

export class ExactPeriods {
  private readonly memory = new Map<string, Saved>();
  private readonly running = new Map<string, Promise<Saved>>();
  private readonly refused = new Map<string, number>();
  private paused: { problem: Problem; until: number } | null = null;
  readonly stats = { memory: 0, saved: 0, joined: 0, retrieved: 0, requests: 0 };

  constructor(private readonly deps: Deps) {}

  private now = () => this.deps.now?.() ?? Date.now();
  private key = (unit: Unit, version: string) => keyOf(this.deps.property(), unit, version, this.now());

  private remember(saved: Saved) {
    this.memory.delete(saved.key);
    this.memory.set(saved.key, saved);
    if (this.memory.size > MEMORY_LIMIT) this.memory.delete(this.memory.keys().next().value!);
  }
  private fresh = (saved: Saved) => isSettled(saved.end, this.now()) || this.now() - Date.parse(saved.retrievedAt) < RECENT_HOURS * 3_600_000;

  private async read(key: string): Promise<{ saved: Saved | null; from: "memory" | "saved" }> {
    const kept = this.memory.get(key);
    if (kept) return { saved: kept, from: "memory" };
    const saved = await this.deps.store.get(key);
    if (saved) this.remember(saved);
    return { saved, from: "saved" };
  }

  /** What is already known. It never contacts Google. */
  async known(units: Unit[], version: string): Promise<{ found: Saved[]; missing: Unit[] }> {
    const found: Saved[] = [];
    const missing: Unit[] = [];
    try {
      const read = await Promise.all(units.map((u) => this.read(this.key(u, version))));
      read.forEach(({ saved, from }, i) => {
        if (!saved || !this.fresh(saved)) return void missing.push(units[i]);
        this.stats[from] += 1;
        found.push(saved);
      });
      return { found, missing };
    } catch (error) {
      // No property is set up, or storage is unreadable. Retrieval then reports the problem.
      this.deps.log?.(String((error as Error).message));
      return { found: [], missing: units };
    }
  }

  /** Asks Google for whatever is missing. It never throws: a failure comes back as a named problem. */
  async retrieve(units: Unit[], version: string, check?: Check): Promise<Retrieved> {
    const waiting: { unit: Unit; answer: Promise<Saved> }[] = [];
    const running = this.deps.separateRequests ? new Map<string, Promise<Saved>>() : this.running;
    try {
      const wanted = units.map((unit) => ({ unit, key: this.key(unit, version) }));
      const refused = (key: string) => (this.refused.get(key) ?? 0) > this.now();
      const fresh = wanted.filter(({ key }) => !running.has(key) && !refused(key));
      this.stats.joined += wanted.filter(({ key }) => running.has(key)).length;
      if (fresh.length) this.start(fresh, running, check);
      for (const { unit, key } of wanted) waiting.push({ unit, answer: running.get(key) ?? Promise.reject(new RetrievalError("rejected", "Recently rejected.")) });
    } catch (error) {
      return { found: [], problem: this.explain(error, []), olderThan: null };
    }
    const found: Saved[] = [];
    let problem: Problem | null = null;
    let olderThan: string | null = null;
    const settled = await Promise.allSettled(waiting.map((w) => w.answer));
    for (const [i, { unit }] of waiting.entries()) {
      const result = settled[i];
      if (result.status === "fulfilled") found.push(result.value);
      else {
        const error: unknown = result.reason;
        const { saved } = await this.read(this.key(unit, version)).catch(() => ({ saved: null }));
        if (saved) {
          found.push(saved);
          if (!olderThan || saved.retrievedAt < olderThan) olderThan = saved.retrievedAt;
        } else problem = error instanceof RetrievalError ? error.problem : "network";
      }
    }
    return { found, problem, olderThan };
  }

  /** Groups periods that share a report, then reports that share a request. */
  private start(wanted: { unit: Unit; key: string }[], running: Map<string, Promise<Saved>>, check?: Check) {
    const groups = new Map<string, { unit: Unit; key: string }[]>();
    for (const w of wanted) {
      const name = `${w.unit.family.id}|${w.unit.part.id}`;
      groups.set(name, [...(groups.get(name) ?? []), w]);
    }
    const reports = [...groups.values()].flatMap((g) => chunk(g, WINDOWS_PER_REPORT));
    for (const batch of chunk(reports, REPORTS_PER_REQUEST)) {
      const answers = this.ask(batch, check);
      for (const { key } of batch.flat()) {
        const answer = answers.then((all) => {
          const one = all.get(key)!;
          if (one instanceof RetrievalError) throw one;
          return one;
        });
        running.set(key, answer);
        const done = () => running.delete(key);
        answer.then(done, done);
      }
    }
  }

  private async ask(batch: { unit: Unit; key: string }[][], check?: Check): Promise<Map<string, Saved | RetrievalError>> {
    const out = new Map<string, Saved | RetrievalError>();
    try {
      if (this.paused && this.now() < this.paused.until) throw new RetrievalError(this.paused.problem, "Waiting before asking Google again.");
      this.stats.requests += 1;
      const label = `custom[${batch.map((r) => `${r[0].unit.family.id}-${r[0].unit.part.id}`).join(",")}] ${batch[0].map((r) => windowName(r.unit.dates)).join(",")}`;
      const reports = await this.deps.run(batch.map((r) => ga4Request(jobOf(r.map((w) => w.unit)))), label);
      if (reports.length !== batch.length) throw new RetrievalError("rejected", "Google answered a different number of reports.");
      this.paused = null;
      const retrievedAt = new Date(this.now()).toISOString();
      for (const [i, wanted] of batch.entries()) {
        try {
          const all = readReport(wanted.map((w) => w.unit), reports[i], this.deps.pages);
          for (const [j, { unit, key }] of wanted.entries()) {
            const wrong = check?.(unit, all[j]);
            if (wrong) throw new RetrievalError("rejected", wrong);
            const saved: Saved = { key, definition: unit.family.definition, family: unit.family.id, part: unit.part.id, start: unit.dates.start, end: unit.dates.end, retrievedAt, values: all[j] };
            this.remember(saved);
            this.stats.retrieved += 1;
            // The answer is still good if saving fails; it is only asked for again later.
            await this.deps.store.put(saved).catch((e: Error) => this.deps.log?.(`Could not save a result: ${e.message}`));
            out.set(key, saved);
          }
        } catch (error) {
          this.explain(error, wanted.map((w) => w.key));
          for (const { key } of wanted) if (!out.has(key)) out.set(key, new RetrievalError("rejected", "This report was not accepted."));
        }
      }
    } catch (error) {
      const problem = this.explain(error, batch.flat().map((b) => b.key));
      for (const { key } of batch.flat()) if (!out.has(key)) out.set(key, new RetrievalError(problem, "The request failed."));
    }
    return out;
  }

  /** Names the problem, logs it once and decides how long to leave Google alone. */
  private explain(error: unknown, keys: string[]): Problem {
    const problem = error instanceof RetrievalError ? error.problem : "network";
    const waiting = this.paused !== null && this.now() < this.paused.until;
    if (waiting) return problem;
    this.deps.log?.(`${problem}: ${(error as Error).message}`);
    if (problem === "rejected") {
      if (this.refused.size > MEMORY_LIMIT) this.refused.clear();
      for (const key of keys) this.refused.set(key, this.now() + PAUSE_MS.rejected);
    } else this.paused = { problem, until: this.now() + PAUSE_MS[problem] };
    return problem;
  }
}

const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

function jobOf(units: Unit[]): Ga4Job {
  const windows = units.map((u) => u.dates);
  return { id: "custom", grain: "none", start: windows[0].start, end: windows[0].end, dimensions: dimensionsOf(units[0]), metric: "totalUsers", filters: filtersOf(units[0]), windows };
}
