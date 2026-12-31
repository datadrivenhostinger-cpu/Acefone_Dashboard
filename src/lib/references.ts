/**
 * Matching key for a keyword. Originals are kept for display; the reference
 * sheets contain invisible characters and mixed case, and GSC reports lowercase.
 */
export function keywordKey(keyword: string): string {
  return keyword
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export type SheetRows = unknown[][];

/** Values below the header cell with exactly this text, in that column only. */
export function columnBelowHeader(rows: SheetRows, header: string): string[] {
  for (let r = 0; r < rows.length; r += 1) {
    const c = rows[r].findIndex((cell) => String(cell).trim() === header);
    if (c === -1) continue;
    return rows
      .slice(r + 1)
      .map((row) => String(row[c] ?? ""))
      .filter((value) => keywordKey(value) !== "");
  }
  throw new Error(`Header "${header}" was not found.`);
}

export type TrackedKeyword = { key: string; originals: string[]; lists: string[] };

/** One entry per distinct keyword, keeping every list it belongs to. */
export function mergeKeywordLists(lists: Record<string, string[]>): TrackedKeyword[] {
  const merged = new Map<string, TrackedKeyword>();
  for (const [list, keywords] of Object.entries(lists)) {
    for (const original of keywords) {
      const key = keywordKey(original);
      const entry = merged.get(key) ?? { key, originals: [], lists: [] };
      if (!entry.originals.includes(original)) entry.originals.push(original);
      if (!entry.lists.includes(list)) entry.lists.push(list);
      merged.set(key, entry);
    }
  }
  return [...merged.values()];
}
