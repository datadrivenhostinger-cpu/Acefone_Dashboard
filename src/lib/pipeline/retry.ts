import { appendFileSync, mkdirSync } from "node:fs";
import { describeError } from "../google/errors";
import { hosted } from "../hosting";

const LOG_DIR = "data/state";
export const REQUEST_LOG = `${LOG_DIR}/requests.jsonl`;
const MAX_ATTEMPTS = 5;
let made = 0;

export function requestsMade(): number {
  return made;
}

export type Source = "gsc" | "ga4" | "sheets";

export function isRetryable(error: unknown): boolean {
  const { kind } = describeError(error);
  if (kind === "quota") return true;
  if (kind !== "other") return false;
  const e = error as { response?: { status?: number }; status?: number; code?: string | number; name?: string };
  const status = Number(e?.response?.status ?? e?.status);
  if (status) return status >= 500 || status === 408;
  // No HTTP status: only genuine network failures are retried, never programming errors.
  return (
    /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR|TimeoutError|AbortError)/.test(`${e?.code ?? e?.name ?? ""}`) ||
    /fetch failed|socket hang up|timed? ?out|aborted|premature close/i.test((error as Error)?.message ?? "")
  );
}

export function backoffMs(attempt: number, random = Math.random()): number {
  return Math.min(60_000, 2_000 * 2 ** (attempt - 1)) * (0.5 + random / 2);
}

/** Runs one API call with bounded retries, and records every HTTP attempt in the local log. */
export async function request<T>(source: Source, label: string, call: () => Promise<T>, attempts = MAX_ATTEMPTS): Promise<T> {
  // Hosted, there is no disk to keep a log on.
  if (!hosted) mkdirSync(LOG_DIR, { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    made += 1;
    const started = Date.now();
    const log = (outcome: string) =>
      // Tests use fake clients, which must not count as real requests.
      hosted ||
      process.env.NODE_TEST_CONTEXT ||
      appendFileSync(
        REQUEST_LOG,
        `${JSON.stringify({ at: new Date().toISOString(), source, label, attempt, ms: Date.now() - started, outcome })}\n`,
      );
    try {
      const result = await call();
      log("ok");
      return result;
    } catch (error) {
      const { kind } = describeError(error);
      log(kind);
      if (attempt >= attempts || !isRetryable(error)) throw error;
      const wait = backoffMs(attempt);
      console.log(`  ${label}: ${kind}, retrying in ${Math.round(wait / 1000)}s (${attempt}/${attempts})`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
