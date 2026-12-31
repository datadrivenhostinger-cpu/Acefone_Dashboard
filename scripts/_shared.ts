import { loadLocalEnv } from "../src/lib/env";
import { describeError } from "../src/lib/google/errors";
import { requestsMade } from "../src/lib/pipeline/retry";

let requests = 0;

/** Counts single calls. Pipeline calls are counted by request(), including retries. */
export function counted<T>(call: Promise<T>): Promise<T> {
  requests += 1;
  return call;
}

export function looksLikeAcefone(...values: (string | null | undefined)[]): boolean {
  return values.some((value) => /ace[\s_-]?fone/i.test(value ?? ""));
}

export async function run(main: () => Promise<void>): Promise<void> {
  try {
    loadLocalEnv();
    await main();
  } catch (error) {
    const { kind, message } = describeError(error);
    console.error(`FAILED [${kind}] ${message}`);
    // 2 means "sign in again", so automation knows that trying again is pointless.
    process.exitCode = kind === "authentication" ? 2 : 1;
  } finally {
    console.log(`API requests: ${requests + requestsMade()}`);
  }
}
