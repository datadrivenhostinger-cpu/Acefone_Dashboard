"use client";

import { useMemo } from "react";
import { formatValue } from "@/lib/dashboard/format";
import type { KeywordRow } from "@/lib/dashboard/keyword-rows";
import type { Rank } from "@/lib/ranking";
import { type Column, DataTable } from "../data-table";

const COLUMNS: Column[] = [
  { label: "Keyword", format: "text" },
  { label: "Current", format: "rank" },
  { label: "Previous", format: "rank" },
  { label: "Change", format: "rank_change", toned: true },
];
const short = (page: string) => page.replace("https://www.acefone.com", "");
const place = (value: number | null) => formatValue(value, "position");

export function changedPage({ pages }: KeywordRow): string | null {
  return pages?.[0] && pages[1] && pages[0] !== pages[1] ? `The main page changed from ${short(pages[1])} to ${short(pages[0])}, so this compares two different pages.` : null;
}
const REASONS: Partial<Record<Rank, string>> = { outside: "Outside the top 100", none: "No observed ranking", unavailable: "Source data is incomplete" };

/** Hover text with the exact figures, and the small second lines. */
function describe(row: KeywordRow, reasons: boolean) {
  const changed = changedPage(row);
  const say = (i: 0 | 1) => {
    const [page, position] = [row.pages?.[i], i === 0 ? row.now : row.old];
    return page ? `Main page: ${short(page)}. Exact position: ${place(position)}. Average across all pages: ${place(row.averages![i])}.` : undefined;
  };
  const hints: Record<string, string | undefined> = {
    Keyword: changed ?? undefined,
    Current: say(0),
    Previous: say(1),
    Change: changed && row.gain !== null ? `Exact change: ${formatValue(row.gain, "position_change")}. ${changed}` : undefined,
  };
  const line = [reasons && REASONS[row.ranks[0]], changed && "Main page changed"].filter(Boolean).join(" · ");
  return { hints, line };
}

type Props = { id: string; name: string; rows: KeywordRow[]; search?: string; pageSize?: number; note?: string; empty?: string; /** Says why a keyword has no place in the top 100. */ reasons?: boolean };

/** Every keyword list in the dashboard: keyword, current, previous and change. */
export function KeywordTable({ rows, reasons = false, ...table }: Props) {
  const made = useMemo(() => {
    const about = rows.map((r) => [r.name, describe(r, reasons)] as const);
    return {
      cells: rows.map((r) => [r.name, r.now, r.old, r.gain]),
      hints: Object.fromEntries(about.map(([name, { hints }]) => [name, Object.fromEntries(Object.entries(hints).filter((h): h is [string, string] => h[1] !== undefined))])),
      lines: Object.fromEntries(about.flatMap(([name, { line }]) => (line ? [[name, { Keyword: line }]] : []))),
    };
  }, [rows, reasons]);
  return <DataTable columns={COLUMNS} rows={made.cells} hints={made.hints} lines={made.lines} {...table} />;
}
