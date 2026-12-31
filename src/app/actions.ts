"use server";

import { loadKeywordView } from "@/lib/dashboard/data";
import type { KeywordRow, RowsRequest } from "@/lib/dashboard/keyword-rows";
import { isDate } from "@/lib/dashboard/ranges";
import { getManifest } from "@/lib/dashboard/store";
import { KEYWORD_LISTS } from "@/lib/keyword-lists";

/** Re-reads the published snapshot pointer. It never signs in, calls Google or writes anything. */
export async function reloadSnapshot(): Promise<{ version: string; builtAt: string } | null> {
  const manifest = await getManifest();
  return manifest && { version: manifest.version, builtAt: manifest.builtAt };
}

/**
 * Every keyword of one category for the dates on screen, asked for when a list is opened. Null means a newer
 * snapshot is out, so the page must reload first. An action, not an address, so nothing in between can cache it.
 */
export async function loadKeywordRows({ version, slug, current, previous, partial }: RowsRequest): Promise<KeywordRow[] | null> {
  const manifest = await getManifest();
  if (!manifest || manifest.version !== version) return null;
  const { start, end } = manifest.range.gsc;
  const valid = [current, previous].every((d) => d === null || (typeof d?.start === "string" && typeof d.end === "string" && isDate(d.start) && isDate(d.end) && d.start <= d.end && d.start >= start && d.end <= end));
  if (typeof slug !== "string" || !Object.hasOwn(KEYWORD_LISTS, slug) || !current || !valid) throw new Error("Unknown keyword list or dates.");
  const pick = (d: { start: string; end: string }) => ({ start: d.start, end: d.end });
  return (await loadKeywordView(slug, pick(current), previous && pick(previous), partial === true)).rows;
}
