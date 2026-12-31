import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { optionalEnv } from "../env";
import { describeError, redact } from "../google/errors";
import { oauthSecrets, requestAccess } from "../google/refresh";
import { hosted, type PrivateStore, privateStore } from "../hosting";
import { isRetryable, request } from "../pipeline/retry";
import { type PeriodStore, type Problem, RetrievalError, type RunReports, type Saved } from "./core";

const DIR = "data/custom-periods";
const FILE_LIMIT = 5000;
const KEY = /^[0-9a-f]{32}$/;

export function propertyName(): string {
  const id = optionalEnv("GA4_PROPERTY_ID");
  if (!id) throw new RetrievalError("signin", "GA4_PROPERTY_ID is not set.");
  return `properties/${id}`;
}

const isSaved = (saved: Saved | null, key: string): saved is Saved => saved?.key === key && Array.isArray(saved.values) && !Number.isNaN(Date.parse(saved.retrievedAt));

/** Results in Workers KV. A damaged or missing one is simply asked for again. */
export function kvStore(open: () => Promise<PrivateStore> = () => privateStore("PERIODS")): PeriodStore {
  return {
    async get(key) {
      if (!KEY.test(key)) return null;
      try {
        const saved = JSON.parse((await (await open()).get(key)) ?? "null") as Saved | null;
        return isSaved(saved, key) ? saved : null;
      } catch {
        return null;
      }
    },
    put: async (saved) => (await open()).put(saved.key, JSON.stringify(saved)),
  };
}

export const periodStore = (): PeriodStore => (hosted ? kvStore() : fileStore());

/** One small private file per result. */
export function fileStore(dir = DIR): PeriodStore {
  const root = () => path.resolve(/* turbopackIgnore: true */ process.cwd(), dir);
  let written = 0;
  return {
    async get(key) {
      if (!KEY.test(key)) return null;
      try {
        const saved = JSON.parse(await readFile(path.join(root(), `${key}.json`), "utf8")) as Saved;
        return isSaved(saved, key) ? saved : null;
      } catch {
        return null; // Missing or damaged: it is asked for again.
      }
    },
    async put(saved) {
      await mkdir(root(), { recursive: true });
      const file = path.join(root(), `${saved.key}.json`);
      // A reader sees the whole file or none of it.
      const temp = `${file}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(saved));
      await rename(temp, file);
      if (written++ % 100 === 0) await prune(root());
    },
  };
}

/** Keeps the folder bounded by dropping the oldest results. */
async function prune(root: string) {
  const names = (await readdir(root)).filter((n) => KEY.test(n.replace(/\.json$/, "")));
  if (names.length <= FILE_LIMIT) return;
  const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(path.join(root, name))).mtimeMs })));
  dated.sort((a, b) => a.at - b.at);
  await Promise.all(dated.slice(0, names.length - FILE_LIMIT).map(({ name }) => rm(path.join(root, name), { force: true })));
}

export async function batchRunReports(property: string, token: string, requests: Parameters<RunReports>[0], fetcher: typeof fetch = fetch): ReturnType<RunReports> {
  const response = await fetcher(`https://analyticsdata.googleapis.com/v1beta/${property}:batchRunReports`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => ({}))) as { reports?: Awaited<ReturnType<RunReports>>; error?: { message?: string } };
  // Shaped like the Google library's errors, but without the request and its token.
  if (!response.ok) throw Object.assign(new Error(data.error?.message ?? `Google answered with status ${response.status}.`), { response: { status: response.status, data } });
  return data.reports ?? [];
}

function problemOf(error: unknown): Problem {
  if ((error as Error)?.name === "ReauthorizationRequired") return "signin";
  const { kind } = describeError(error);
  if (kind === "authentication" || kind === "permission" || kind === "api-disabled") return "signin";
  if (kind === "quota") return "quota";
  return isRetryable(error) ? "network" : "rejected";
}

/** A fresh access token each time: tokens are never kept, and new periods are rare. */
async function accessToken(): Promise<string> {
  const secrets = oauthSecrets();
  if (secrets) return (await requestAccess(secrets)).token;
  if (hosted) throw new RetrievalError("signin", "The Google sign-in secrets are not set.");
  // Loaded only when needed, so ordinary pages never pay for the Google library.
  const { getReadClient } = await import("../google/oauth");
  return (await (await getReadClient()).getAccessToken()).token!;
}

/** Read-only GA4 reports with the sign-in the pipeline already uses. A reader is waiting, so it gives up early. */
export const googleReports: RunReports = async (requests, label) => {
  if (process.env.NODE_TEST_CONTEXT) throw new RetrievalError("network", "Tests never contact Google.");
  try {
    const token = await accessToken();
    return await request("ga4", label, () => batchRunReports(propertyName(), token, requests), 2);
  } catch (error) {
    // The raw error carries request headers, so only a redacted summary goes on.
    throw new RetrievalError(problemOf(error), redact((error as Error)?.message ?? "Unknown error"));
  }
};
