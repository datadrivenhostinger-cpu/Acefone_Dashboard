import type { ReactNode } from "react";
import { type DateRules, type Dates, daysIn, formatDate, formatMonth, formatRange, isWholeMonth, nameRange, PRESETS, type Selection } from "@/lib/dashboard/ranges";
import { FEATURES } from "@/lib/dashboard/features";
import { type ConnectedSource, SOURCES } from "@/lib/dashboard/sources";
import type { Manifest } from "@/lib/pipeline/snapshot";
import { DownloadProvider } from "./downloads";
import { DownloadSoonMenu, SourceMenu } from "./report-menus";
import { DateMenu, DownloadMenu, RefreshButton } from "./toolbar";
import { Notice, Unavailable } from "./ui";


export const formatStamp = (iso: string) =>
  `${new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso))} IST`;

type Props = {
  title: string;
  source: ConnectedSource | "both";
  geography: string;
  manifest: Manifest | null;
  /** Dates shown under the title. */
  period: string;
  comparison: string | null;
  definitions: [string, string][];
  controls?: ReactNode;
  footer?: string;
  children: ReactNode;
};

/** Everything around a report: title, dates, controls and a closing note on where the data comes from. */
export function Frame({ title, source, geography, manifest, period, comparison, definitions, controls, footer, children }: Props) {
  const ids: ConnectedSource[] = source === "both" ? ["gsc", "ga4"] : [source];
  const sourceName = ids.map((id) => SOURCES[id].name).join(" and ");
  const about: [string, string][] = [
    ["Report", title],
    ["Client", "Acefone"],
    ["Source", sourceName],
    ["Geography", geography],
    ["Period", period],
    ["Compared with", comparison ?? "No comparison"],
    ...(manifest ? ([["Data updated", formatStamp(manifest.retrievedAt)]] as [string, string][]) : []),
    ...definitions,
  ];
  return (
    <DownloadProvider about={about} file={[title, period]}>
      <div className="rise">
        <header className="mb-4 flex min-h-14 flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="text-[13px] text-muted">
              {period}
              {comparison && `, compared with ${comparison}`} · {geography}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {source !== "both" && <SourceMenu active={source} />}
            {controls}
            {FEATURES.exports ? <DownloadMenu /> : source !== "both" && <DownloadSoonMenu />}
            {manifest && <RefreshButton version={manifest.version} />}
          </div>
        </header>
        <div className="space-y-4">
          {manifest ? (
            children
          ) : (
            <Unavailable title="No data is available yet">
              Run <code>npm run build:data</code> in the project folder, then reload this page.
            </Unavailable>
          )}
        </div>
        {manifest && (
          <details className="group mt-5 text-[13px] text-muted">
            <summary className="w-fit rounded">
              {sourceName}, updated {formatStamp(manifest.retrievedAt)}. <span className="font-medium text-brand">About this data</span>
            </summary>
            <dl className="panel mt-2 grid gap-x-6 gap-y-1.5 p-4 text-body sm:grid-cols-[190px_1fr]">
              {ids.map((id) => (
                <CoverageRow key={id} id={id} dates={manifest.range[id]} missing={manifest.missingDates[id]} />
              ))}
              {definitions.map(([term, text]) => (
                <div key={term} className="contents">
                  <dt className="font-medium text-ink">{term}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
              {footer && (
                <div className="contents">
                  <dt className="font-medium text-ink">Note</dt>
                  <dd>{footer}</dd>
                </div>
              )}
            </dl>
          </details>
        )}
      </div>
    </DownloadProvider>
  );
}

function CoverageRow({ id, dates, missing }: { id: ConnectedSource; dates: Dates; missing: string[] }) {
  const source = SOURCES[id];
  return (
    <div className="contents">
      <dt className="font-medium text-ink">{source.name}</dt>
      <dd>
        {formatDate(dates.start)} to {formatDate(dates.end)}, {source.zone}. {source.detail}{" "}
        {missing.length === 0 ? "No missing dates." : `Unavailable dates: ${missing.map(formatDate).join(", ")}.`}
      </dd>
    </div>
  );
}

export function DateControl({ selection, coverage, hidden }: { selection: Selection | null; coverage: Dates; hidden: DateRules["hidden"] }) {
  const dates = selection ?? coverage;
  return (
    <DateMenu
      key={`${dates.start}${dates.end}`}
      preset={selection?.preset ?? "custom"}
      label={selection ? formatRange(selection) : "Choose dates"}
      dates={dates}
      coverage={coverage}
      hidden={hidden}
    />
  );
}

export function describePeriod(selection: Selection): string {
  const name = formatRange(selection);
  return isWholeMonth(selection) ? formatMonth(selection.start) : selection.preset === "custom" ? name : `${name} (${PRESETS[selection.preset].charAt(0).toLowerCase()}${PRESETS[selection.preset].slice(1)})`;
}

/** Tells the reader when the figures cover less than they asked for. */
export function RangeNotices({ selection, coverage }: { selection: Selection; coverage: Dates }) {
  return (
    <>
      {selection.coverage === "partial" && (
        <Notice tone="warn" title={`Incomplete coverage: ${selection.coveredDays} of ${selection.days} selected days have data`}>
          Figures below cover {formatRange(selection.covered!)} only. Data is available from {formatDate(coverage.start)} to {formatDate(coverage.end)}.
        </Notice>
      )}
      {selection.preset === "client-30" && selection.previous && (
        <Notice>This matches the weekly tracker: 30 days ending on a Saturday, compared with the report a week earlier. The two periods share 23 days.</Notice>
      )}
      {selection.monthToDate && (
        <Notice tone="warn" title="Partial month">
          This month is still running. Figures cover {formatRange(selection)}
          {selection.previous && ` and are compared with the same days a month earlier, ${formatRange(selection.previous)}`}.
        </Notice>
      )}
    </>
  );
}

/** Says in words how custom dates are compared, for pages where the client's own comparison differs. */
export function ComparisonNotice({ selection }: { selection: Selection }) {
  const { preset, previous, compared } = selection;
  if (!previous || preset === "client-30" || preset === "week-thu-wed" || (preset !== "custom" && compared === "before")) return null;
  const shared = daysIn({ start: selection.start, end: previous.end });
  return (
    <Notice>
      {compared === "week-earlier"
        ? `Compared with the same number of days ending one week earlier, ${formatRange(previous)}.${shared > 0 ? ` The two periods share ${shared} ${shared === 1 ? "day" : "days"}.` : ""}`
        : `Compared with the ${isWholeMonth(selection) ? "month" : `${selection.days} ${selection.days === 1 ? "day" : "days"}`} just before, ${formatRange(previous)}. The two periods do not overlap.`}
    </Notice>
  );
}

export const comparisonName = (selection: Selection) => (selection.previous ? nameRange(selection.previous) : null);
