"use client";

import { useMemo, useState } from "react";
import { FEATURES } from "@/lib/dashboard/features";
import { exactNote, type Format, formatValue, pageName, SAME_POSITION } from "@/lib/dashboard/format";
import type { Cell } from "@/lib/pipeline/datasets";
import { useDownloads, useExport } from "./downloads";
import { Icon } from "./icons";

export type Column = {
  label: string;
  format: Format;
  /** Full name used in exports, where there is no surrounding page to explain it. */
  exportLabel?: string;
  /** Colours changes green or red. */
  toned?: boolean;
  /** Shows a page address as a readable name. "link" also opens the full address. */
  page?: "link" | "plain";
};

const SITE = "https://www.acefone.com";

function Page({ address, link }: { address: string; link: boolean }) {
  const url = address.startsWith("http") ? address : `${SITE}${address}`;
  const path = <span className="block truncate text-xs font-normal text-muted">{address.replace(SITE, "")}</span>;
  return (
    <span className="block max-w-[22rem] min-w-40" title={link ? url : address}>
      <span className="block truncate">{pageName(address)}</span>
      {link ? (
        <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:underline">
          {path}
          <Icon name="external" size={11} className="shrink-0 text-muted" />
          <span className="sr-only">Opens in a new tab</span>
        </a>
      ) : (
        path
      )}
    </span>
  );
}

type Props = {
  id: string;
  name: string;
  columns: Column[];
  rows: Cell[][];
  search?: string;
  note?: string;
  empty?: string;
  pageSize?: number;
  /** Column index and direction applied before the reader sorts anything. */
  sort?: { column: number; descending: boolean };
  /** Extra export facts that differ from the page, such as a table's own month. */
  about?: [string, string][];
  /** Tooltips by row name (its first cell) and column label. They replace the exact-average tooltip. */
  hints?: Record<string, Record<string, string>>;
  /** A small second line inside a cell, by row name and column label. */
  lines?: Record<string, Record<string, string>>;
};

/** Unavailable values always sort last, whichever way the column is ordered. */
export function sortRows(rows: Cell[][], column: number, descending: boolean): Cell[][] {
  return [...rows].sort((a, b) => {
    const [x, y] = [a[column], b[column]];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return descending ? -order : order;
  });
}

/** Rows with the text anywhere in a text cell, whatever its case. */
export function searchRows(rows: Cell[][], query: string): Cell[][] {
  const wanted = query.trim().toLowerCase();
  return wanted ? rows.filter((row) => row.some((v) => typeof v === "string" && v.toLowerCase().includes(wanted))) : rows;
}

/** A position change too small to count reads as 0, so it takes no colour. */
const tone = (value: Cell, format: Format) =>
  typeof value !== "number" || value === 0 || (format === "rank_change" && Math.abs(value) < SAME_POSITION) ? "" : value > 0 ? "text-good-ink" : "text-bad";

export function DataTable({ id, name, columns, rows, search, note, empty, pageSize = 10, sort, about, hints, lines }: Props) {
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState(sort ?? null);
  const [size, setSize] = useState(pageSize);
  const { save } = useDownloads();

  const shown = useMemo(() => {
    const found = searchRows(rows, query);
    return order ? sortRows(found, order.column, order.descending) : found;
  }, [rows, query, order]);
  const visible = shown.slice(0, size);

  useExport(id, name, () => ({
    columns: columns.map((c) => c.exportLabel ?? c.label),
    rows: shown,
    about: [...(about ?? []), ...(query.trim() ? [["Search filter", query.trim()] as [string, string]] : [])],
  }));

  const reorder = (column: number) => {
    setOrder((now) => (now?.column === column ? { column, descending: !now.descending } : { column, descending: !["text", "rank"].includes(columns[column].format) }));
  };

  return (
    <div>
      {(search || FEATURES.exports) && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {search ? (
            <label className="flex h-9 w-64 max-w-full items-center gap-2 rounded-lg border border-line transition-colors duration-150 bg-white px-2.5 text-muted focus-within:border-brand">
              <Icon name="search" size={14} />
              <span className="sr-only">{search}</span>
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSize(pageSize);
                }}
                placeholder={search}
                className="w-full bg-transparent text-ink outline-none placeholder:text-muted"
              />
            </label>
          ) : (
            <span />
          )}
          {FEATURES.exports && (
            <div className="flex gap-1">
              {(["xlsx", "csv"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={shown.length === 0}
                  onClick={() => save(kind, id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-muted hover:bg-tint hover:text-ink disabled:opacity-50"
                  aria-label={`Download ${name} as ${kind === "xlsx" ? "Excel" : "CSV"}`}
                >
                  <Icon name="file" size={14} />
                  {kind === "xlsx" ? "Excel" : "CSV"}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">{name}</caption>
          <thead>
            <tr className="border-b border-line text-left text-muted">
              {columns.map((c, i) => (
                <th
                  key={c.label}
                  scope="col"
                  aria-sort={order?.column === i ? (order.descending ? "descending" : "ascending") : "none"}
                  className={`px-1 py-1 font-medium whitespace-nowrap first:pl-0 last:pr-0 sm:px-2 ${c.format === "text" ? "" : "text-right"}`}
                >
                  <button type="button" onClick={() => reorder(i)} className={`inline-flex items-center gap-1 rounded py-1 hover:text-ink ${c.format === "text" ? "" : "flex-row-reverse"}`}>
                    {c.label}
                    {order?.column === i && (
                      <span aria-hidden="true" className="text-[10px]">
                        {order.descending ? "▼" : "▲"}
                      </span>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={`${row[0]}|${row[1]}`} className="border-b border-line transition-colors duration-150 last:border-0 hover:bg-tint">
                {columns.map((c, i) => (
                  <td
                    key={c.label}
                    title={hints?.[String(row[0])]?.[c.label] ?? exactNote(row[i], c.format)}
                    className={`px-1 py-2 first:pl-0 last:pr-0 sm:px-2 ${
                      c.format === "text" ? `break-words ${i === 0 ? `font-medium text-ink ${columns.length > 4 ? "min-w-44" : "min-w-28"}` : ""}` : "text-right whitespace-nowrap tabular-nums"
                    } ${row[i] === null ? "text-muted" : c.toned ? tone(row[i], c.format) : ""}`}
                  >
                    {c.page && typeof row[i] === "string" ? <Page address={row[i]} link={c.page === "link"} /> : formatValue(row[i], c.format)}
                    {lines?.[String(row[0])]?.[c.label] && <span className="block max-w-[22rem] truncate text-xs font-normal text-muted">{lines[String(row[0])][c.label]}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="py-6 text-center text-muted">{query ? `Nothing matches "${query}".` : (empty ?? "No rows for this selection.")}</p>}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
      {(shown.length > pageSize || query) && shown.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
          <span>
            Showing {visible.length} of {shown.length.toLocaleString("en-US")}
          </span>
          {size < shown.length && (
            <button type="button" className="font-medium text-brand hover:underline" onClick={() => setSize(size < 25 ? 25 : size * 2)}>
              Show more
            </button>
          )}
          {size > pageSize && (
            <button type="button" className="font-medium text-brand hover:underline" onClick={() => setSize(pageSize)}>
              Show less
            </button>
          )}
        </div>
      )}
    </div>
  );
}
