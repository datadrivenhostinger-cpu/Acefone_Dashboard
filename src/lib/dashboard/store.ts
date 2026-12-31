import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";
import { cache } from "react";
import { DERIVED_TABLES, derivedFiles } from "../pipeline/derived";
import type { Manifest, SnapshotTable } from "../pipeline/snapshot";
import type { TrackedKeyword } from "../references";
import { hosted, privateStore } from "../hosting";
import { LruCache } from "./lru";

/** Files of one version never change, so Cloudflare may keep them nearby. The manifest names the version. */
const NEARBY = { version: 86_400, manifest: 60 };

/** The only way pages reach private data: files on this computer, or a private store when hosted. */
async function read(file: string): Promise<string> {
  if (hosted) {
    const content = await (await privateStore("SNAPSHOT")).get(file, { cacheTtl: file.endsWith("manifest.json") ? NEARBY.manifest : NEARBY.version });
    if (content === null) throw new Error(`${file} is not in the store.`);
    return content;
  }
  return readFile(path.join(/* turbopackIgnore: true */ process.cwd(), file), "utf8");
}

/** Parsed files. A whole visit to every active page needs about 20. */
const files = new LruCache<Promise<unknown>>(24, hosted);
/** Results worked out from them, for repeated dates and categories. */
const results = new LruCache<Promise<unknown>>(150, hosted);
export const cacheStats = () => ({ files: { ...files.stats, size: files.size }, results: { ...results.stats, size: results.size } });
let current: Manifest | null = null;

function isManifest(value: unknown): value is Manifest {
  const m = value as Manifest | null;
  return Boolean(m && /^[0-9a-f]{16}$/.test(m.version) && m.range?.gsc && m.range?.ga4 && m.reports && m.files?.length);
}

/** The latest validated snapshot. If a new one is unreadable, the last good one stays in use. */
export const getManifest = cache(async (): Promise<Manifest | null> => {
  await connection();
  try {
    const next: unknown = JSON.parse(await read("snapshots/manifest.json"));
    if (isManifest(next) && next.version !== current?.version) {
      current = next;
      files.keepOnly(next.version);
      results.keepOnly(next.version);
    } else if (isManifest(next)) current = next;
  } catch {
    // Keep `current`. Pages show an unavailable state if there has never been a good snapshot.
  }
  return current;
});

async function load<T>(file: string): Promise<T> {
  const manifest = await getManifest();
  if (!manifest?.files.includes(file)) throw new Error("That dataset is not in the snapshot.");
  const { version } = manifest;
  return files.get(`${version}|${file}`, () => read(`snapshots/${version}/${file}`).then(JSON.parse)) as Promise<T>;
}

/** An index file, or the same thing worked out from the full tables if this snapshot was written without it. */
export async function loadDerived<T>(file: string): Promise<T> {
  const manifest = (await getManifest())!;
  if (manifest.files.includes(file)) return load<T>(file);
  return files.get(`${manifest.version}|${file}`, async () => {
    const [{ keywords }, ...tables] = await Promise.all([loadLists(), ...DERIVED_TABLES.map(loadTable)]);
    const table = (name: string) => tables[DERIVED_TABLES.indexOf(name)];
    return derivedFiles({ table, keywords, range: manifest.range.gsc, missing: manifest.missingDates.gsc }).get(file)!();
  }) as Promise<T>;
}

/** Keeps a result under its data version and every filter that shaped it, so no two selections can mix. */
export async function remember<T>(filters: (string | number | boolean | null)[], make: (manifest: Manifest) => Promise<T>): Promise<T> {
  const manifest = (await getManifest())!;
  return results.get(`${manifest.version}|${JSON.stringify(filters)}`, () => make(manifest)) as Promise<T>;
}

export const loadTable = (name: string) => load<SnapshotTable>(`${name}.json`);
export const loadLists = () => load<{ keywords: TrackedKeyword[]; pages: string[] }>("lists.json");
export const loadBreakdown = (month: string, dimension: string) => load<SnapshotTable>(`breakdown/${month}-${dimension}.json`);
export const loadReport = (type: string, start: string) =>
  load<Record<"summary" | "keywords" | "pages" | "ai_chatgpt", SnapshotTable>>(`reports/${type}-${start}.json`);

async function readOr<T>(file: string, fallback: T): Promise<T> {
  await connection();
  try {
    return JSON.parse(await read(file)) as T;
  } catch {
    return fallback;
  }
}

/** Last known connection state, with the time it was read so ages can be worked out. */
export const loadStatus = async () => ({
  ...(await readOr<{ authorizedAt?: string; lastExtraction?: string; lastPublication?: string }>("data/state/status.json", {})),
  readAt: Date.now(),
});
