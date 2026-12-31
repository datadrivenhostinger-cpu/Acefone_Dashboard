import { addDays } from "../dates";
import { sundayOf } from "../periods";
import type { Manifest } from "./snapshot";

type Released = Pick<Manifest, "range" | "rowCounts">;

/** Google revises recent days, so a table may lose a few rows, but never a noticeable part of its history. */
const SHRINK = 0.01;

/** Reasons not to replace what clients see now. The build's own validation has already passed by this point. */
export function releaseProblems(previous: Released | null, next: Released): string[] {
  if (!previous) return [];
  const problems: string[] = [];
  for (const source of ["gsc", "ga4"] as const) {
    const [was, now] = [previous.range[source], next.range[source]];
    if (now.start > was.start) problems.push(`${source}: history now starts ${now.start}, not ${was.start}`);
    if (now.end < was.end) problems.push(`${source}: data now ends ${now.end}, before ${was.end}`);
  }
  for (const [name, rows] of Object.entries(previous.rowCounts)) {
    const now = next.rowCounts[name] ?? 0;
    if (now < rows * (1 - SHRINK)) problems.push(`${name}: ${now} rows, was ${rows}`);
  }
  return problems;
}

/** Google sometimes finalizes late. The reports then stay on the week before, which is right but worth saying. */
export function lateSources(range: Released["range"], today: string): string[] {
  const saturday = addDays(sundayOf(today), -1);
  return (["gsc", "ga4"] as const).filter((s) => range[s].end < saturday).map((s) => `${s === "gsc" ? "Search Console" : "GA4"} is final only to ${range[s].end}, so reports ending ${saturday} are not in yet`);
}

type Upload = { key: string; value: string };

/** What the private store needs: the version's files, then separately the manifest that makes them visible. */
export function snapshotUpload(manifest: Manifest, read: (file: string) => string): { files: Upload[]; pointer: Upload } {
  const at = `snapshots/${manifest.version}`;
  const value = JSON.stringify(manifest);
  return {
    // The version keeps its own manifest too, which is all a rollback has to copy back.
    files: [...manifest.files.map((f) => ({ key: `${at}/${f}`, value: read(f) })), { key: `${at}/manifest.json`, value }],
    pointer: { key: "snapshots/manifest.json", value },
  };
}

/** Stored files of versions that are neither shown now nor kept for a rollback. Anything unfamiliar is left alone. */
export function expiredKeys(stored: string[], keep: (string | undefined)[]): string[] {
  return stored.filter((key) => {
    const version = key.match(/^snapshots\/([0-9a-f]{16})\//)?.[1];
    return version !== undefined && !keep.includes(version);
  });
}
