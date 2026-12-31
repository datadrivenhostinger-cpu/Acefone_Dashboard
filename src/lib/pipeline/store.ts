import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Writes through a temporary file so an interrupted run never leaves half a file. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
}

export function readJson<T>(file: string): T | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
}

export type Checkpoint<R> = { id: string; signature: string; fetchedAt: string; result: R };

/** A checkpoint counts only if it was made by exactly the same request. */
export function signatureOf(definition: unknown): string {
  return createHash("sha256").update(JSON.stringify(definition)).digest("hex").slice(0, 16);
}

export function checkpointFile(id: string, dir = "data/raw"): string {
  return path.join(dir, `${id}.json`);
}

export function loadCheckpoint<R>(id: string, definition: unknown, dir?: string): Checkpoint<R> | null {
  const saved = readJson<Checkpoint<R>>(checkpointFile(id, dir));
  return saved?.signature === signatureOf(definition) ? saved : null;
}

export function saveCheckpoint<R>(id: string, definition: unknown, result: R, dir?: string): void {
  writeJson(checkpointFile(id, dir), {
    id,
    signature: signatureOf(definition),
    fetchedAt: new Date().toISOString(),
    result,
  });
}
