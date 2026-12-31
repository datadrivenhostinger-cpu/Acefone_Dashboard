export type Cell = string | number | null;
export type ColumnType = "date" | "text" | "count" | "decimal" | "signed";
export type Column = { name: string; type: ColumnType; nullable?: boolean };
export type Dataset = {
  sheet: "raw" | "report";
  columns: Column[];
  /** Columns that together identify a row. */
  key: string[];
  /** Existing rows outside the new date range are kept; null replaces the whole table. */
  dateColumn: string | null;
};
export type Table = { name: string; rows: Cell[][] };

const c = (name: string, type: ColumnType, nullable = false): Column => ({ name, type, nullable });
const period = [c("period_type", "text"), c("period_start", "date"), c("period_end", "date")];
const gsc = [c("clicks", "count"), c("impressions", "count"), c("position", "decimal", true)];

export const DATASETS: Record<string, Dataset> = {
  gsc_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("segment", "text"), ...gsc],
    key: ["date", "geography", "segment"],
    dateColumn: "date",
  },
  keyword_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("keyword", "text"), ...gsc],
    key: ["date", "geography", "keyword"],
    dateColumn: "date",
  },
  keyword_page_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("keyword", "text"), c("page", "text"), c("clicks", "count"), c("impressions", "count"), c("position", "decimal")],
    key: ["date", "geography", "keyword", "page"],
    dateColumn: "date",
  },
  gsc_breakdown_monthly: {
    sheet: "raw",
    columns: [
      c("month", "date"),
      c("data_through", "date"),
      c("geography", "text"),
      c("dimension", "text"),
      c("rank_by_clicks", "count"),
      c("value", "text"),
      ...gsc,
    ],
    key: ["month", "geography", "dimension", "value"],
    dateColumn: "month",
  },
  ga4_channel_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("segment", "text"), c("sessions", "count")],
    key: ["date", "geography", "segment"],
    dateColumn: "date",
  },
  ga4_page_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("page", "text"), c("organic_sessions", "count")],
    key: ["date", "geography", "page"],
    dateColumn: "date",
  },
  ai_daily: {
    sheet: "raw",
    columns: [
      c("date", "date"),
      c("geography", "text"),
      c("platform", "text"),
      c("source", "text"),
      c("medium", "text"),
      c("sessions", "count"),
    ],
    key: ["date", "geography", "source", "medium"],
    dateColumn: "date",
  },
  chatgpt_page_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("geography", "text"), c("landing_page", "text"), c("chatgpt_sessions", "count")],
    key: ["date", "geography", "landing_page"],
    dateColumn: "date",
  },
  ga4_period: {
    sheet: "raw",
    columns: [
      ...period,
      c("data_through", "date"),
      c("geography", "text"),
      c("segment", "text"),
      c("item", "text"),
      c("metric", "text"),
      c("value", "count"),
    ],
    key: ["period_type", "period_start", "segment", "item", "metric"],
    dateColumn: "period_start",
  },
  client_daily: {
    sheet: "raw",
    columns: [c("date", "date"), c("definition", "text"), c("geography", "text"), c("item", "text"), c("value", "count")],
    key: ["date", "definition", "geography", "item"],
    dateColumn: "date",
  },
  client_period: {
    sheet: "raw",
    columns: [
      c("definition", "text"),
      c("geography", "text"),
      c("item", "text"),
      ...period,
      c("report_date", "date"),
      c("data_through", "date"),
      c("status", "text"),
      c("value", "count"),
    ],
    key: ["definition", "geography", "item", "period_type", "period_start", "period_end"],
    dateColumn: "period_start",
  },
  metric_registry: {
    sheet: "raw",
    columns: ["definition", "label", "source", "metric", "dimensions", "filters", "not_applied", "geographies", "reporting_window", "aggregation", "coverage", "validation"].map((n) => c(n, "text")),
    key: ["definition"],
    dateColumn: null,
  },
  config_lists: {
    sheet: "raw",
    columns: [c("type", "text"), c("list", "text"), c("item", "text"), c("match_key", "text")],
    key: ["type", "list", "match_key"],
    dateColumn: null,
  },
  summary: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("source", "text"),
      c("geography", "text"),
      c("segment", "text"),
      c("metric", "text"),
      c("current", "decimal", true),
      c("previous", "decimal", true),
      c("change", "signed", true),
      c("change_pct", "signed", true),
      c("position_improvement", "signed", true),
    ],
    key: ["period_type", "period_start", "source", "geography", "segment", "metric"],
    dateColumn: "period_start",
  },
  keywords: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("geography", "text"),
      c("keyword", "text"),
      c("lists", "text"),
      c("clicks", "count", true),
      c("previous_clicks", "count", true),
      c("clicks_change", "signed", true),
      c("clicks_change_pct", "signed", true),
      c("impressions", "count", true),
      c("previous_impressions", "count", true),
      c("impressions_change", "signed", true),
      c("impressions_change_pct", "signed", true),
      c("ctr", "decimal", true),
      c("previous_ctr", "decimal", true),
      c("position", "decimal", true),
      c("previous_position", "decimal", true),
      c("position_improvement", "signed", true),
    ],
    key: ["period_type", "period_start", "geography", "keyword"],
    dateColumn: "period_start",
  },
  pages: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("geography", "text"),
      c("page", "text"),
      c("metric", "text"),
      c("current", "count", true),
      c("previous", "count", true),
      c("change", "signed", true),
      c("change_pct", "signed", true),
    ],
    key: ["period_type", "period_start", "page", "metric"],
    dateColumn: "period_start",
  },
  ai_chatgpt: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("geography", "text"),
      c("segment", "text"),
      c("item", "text"),
      c("metric", "text"),
      c("current", "decimal", true),
      c("previous", "decimal", true),
      c("change", "signed", true),
      c("change_pct", "signed", true),
    ],
    key: ["period_type", "period_start", "segment", "item", "metric"],
    dateColumn: "period_start",
  },
  client_traffic: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("definition", "text"),
      c("geography", "text"),
      c("item", "text"),
      c("current", "decimal", true),
      c("previous", "decimal", true),
      c("change", "signed", true),
      c("change_pct", "signed", true),
    ],
    key: ["period_type", "period_start", "definition", "geography", "item"],
    dateColumn: "period_start",
  },
  /** One row per keyword and client reporting window. clicks, impressions and position belong to the ranking definition. */
  keyword_tracker: {
    sheet: "report",
    columns: [
      ...period,
      c("data_through", "date"),
      c("status", "text"),
      c("geography", "text"),
      c("keyword", "text"),
      c("lists", "text"),
      c("ranking_definition", "text"),
      c("main_page", "text", true),
      c("clicks", "count", true),
      c("impressions", "count", true),
      c("position", "decimal", true),
      c("previous_main_page", "text", true),
      c("previous_position", "decimal", true),
      c("position_improvement", "signed", true),
      c("page_change", "text"),
      c("main_page_selection", "text"),
      c("keyword_clicks", "count", true),
      c("keyword_impressions", "count", true),
      c("keyword_average_position", "decimal", true),
    ],
    key: ["period_type", "period_start", "geography", "keyword", "ranking_definition"],
    dateColumn: "period_start",
  },
};

export function header(name: string): string[] {
  return DATASETS[name].columns.map((column) => column.name);
}

export function rowKey(name: string, row: Cell[]): string {
  const names = header(name);
  return DATASETS[name].key.map((k) => row[names.indexOf(k)]).join("\u0001");
}

/** Every schema problem, limited to a few examples per table. */
export function schemaErrors(table: Table): string[] {
  const { columns } = DATASETS[table.name];
  const errors: string[] = [];
  const seen = new Set<string>();
  if (table.rows.length === 0) errors.push(`${table.name}: no rows`);
  table.rows.forEach((row, r) => {
    if (row.length !== columns.length) errors.push(`${table.name} row ${r}: ${row.length} cells, expected ${columns.length}`);
    columns.forEach((column, i) => {
      const value = row[i];
      const ok =
        value === null
          ? column.nullable
          : column.type === "date"
            ? typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
            : column.type === "text"
              ? typeof value === "string" && value !== ""
              : typeof value === "number" &&
                Number.isFinite(value) &&
                (column.type === "signed" || value >= 0) &&
                (column.type !== "count" || Number.isInteger(value));
      if (!ok) errors.push(`${table.name} row ${r}: bad ${column.name} (${JSON.stringify(value)})`);
    });
    const key = rowKey(table.name, row);
    if (seen.has(key)) errors.push(`${table.name} row ${r}: duplicate key ${key.replaceAll("\u0001", " | ")}`);
    seen.add(key);
  });
  return errors.length > 5 ? [...errors.slice(0, 5), `${table.name}: ${errors.length - 5} more`] : errors;
}

/**
 * Upsert by date range: new rows replace everything in the dates they cover, and
 * older or newer rows already published stay. This also clears rows that dropped
 * out of a monthly top list, which a plain key upsert would leave behind.
 */
export function mergeRows(name: string, existing: Cell[][], fresh: Cell[][]): Cell[][] {
  const { dateColumn } = DATASETS[name];
  if (!dateColumn || existing.length === 0) return fresh;
  const at = header(name).indexOf(dateColumn);
  const dates = fresh.map((row) => String(row[at]));
  const min = dates.reduce((a, b) => (a < b ? a : b));
  const max = dates.reduce((a, b) => (a > b ? a : b));
  const kept = existing.filter((row) => String(row[at]) < min || String(row[at]) > max);
  return [...kept.filter((r) => String(r[at]) < min), ...fresh, ...kept.filter((r) => String(r[at]) > max)];
}
