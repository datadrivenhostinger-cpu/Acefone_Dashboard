import { appendFileSync, existsSync } from "node:fs";
import { todayIn } from "../src/lib/dates";
import { lateSources, releaseProblems } from "../src/lib/pipeline/release";
import type { Manifest } from "../src/lib/pipeline/snapshot";
import { readJson, writeJson } from "../src/lib/pipeline/store";
import { run } from "./_shared";

const RELEASED = "data/state/released.json";

/**
 * Last check before anything is published: compares the new snapshot with the one released before it.
 * No requests. With --done it records the new snapshot as released, for the next run to compare with.
 */
run(async () => {
  const next = readJson<Manifest>("snapshots/manifest.json");
  if (!next) throw new Error('No snapshot. Run "npm run build:data" first.');
  const { version, range, rowCounts } = next;
  if (process.argv.includes("--done")) {
    writeJson(RELEASED, { version, range, rowCounts });
    return console.log(`Recorded ${version} as released.`);
  }
  const absent = next.files.filter((f) => !existsSync(`snapshots/${version}/${f}`));
  const problems = [...absent.map((f) => `missing file ${f}`), ...releaseProblems(readJson<Manifest>(RELEASED), next)];
  const lines = [
    `Snapshot ${version}: Search Console to ${range.gsc.end}, GA4 to ${range.ga4.end}`,
    ...lateSources(range, todayIn("Asia/Kolkata")).map((l) => `Late: ${l}`),
    ...problems.map((p) => `Blocked: ${p}`),
  ];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.map((l) => `- ${l}`).join("\n")}\n`);
  if (problems.length) throw new Error("This snapshot must not replace the current one.");
});
