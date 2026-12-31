import type { ReactNode } from "react";
import { describeDelta, type Format, formatKpi } from "@/lib/dashboard/format";
import type { Insight } from "@/lib/dashboard/insights";
import type { Num } from "@/lib/metrics";
import { Icon, type IconName } from "./icons";

/** A definition on hover or focus. It spans the nearest positioned box, so it cannot run off the page. */
export function Info({ text, light = false }: { text: string; light?: boolean }) {
  return (
    <span className="group/info">
      <button type="button" aria-label={`What this means: ${text}`} className={`block rounded-full p-0.5 transition-colors duration-150 ${light ? "text-white/75 hover:text-white" : "text-muted hover:text-brand"}`}>
        <Icon name="info" size={14} />
      </button>
      <span
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-2 top-10 z-20 max-w-sm translate-y-1 rounded-lg bg-ink px-3 py-2 text-xs font-normal text-white opacity-0 shadow-pop transition-[opacity,transform,visibility] duration-150 group-focus-within/info:visible group-focus-within/info:translate-y-0 group-focus-within/info:opacity-100 group-hover/info:visible group-hover/info:translate-y-0 group-hover/info:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

type SectionProps = { title: string; note?: ReactNode; help?: string; aside?: ReactNode; children: ReactNode; className?: string; /** false: starts closed and can be opened. */ open?: boolean; /** Called when a closed section is opened. Browser components only. */ onOpen?: () => void };

export function Section({ title, note, help, aside, children, className = "", open, onOpen }: SectionProps) {
  const heading = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {help && <Info text={help} />}
      {note && <span className="text-[13px] text-muted">{note}</span>}
    </span>
  );
  if (open === undefined) {
    return (
      <section className={`panel p-4 sm:p-5 ${className}`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {heading}
          {aside}
        </div>
        {children}
      </section>
    );
  }
  return (
    <details open={open} onToggle={onOpen && ((e) => e.currentTarget.open && onOpen())} className={`panel group ${className}`}>
      <summary className="flex items-center justify-between gap-3 rounded-xl px-4 py-3.5 transition-colors duration-150 hover:bg-tint sm:px-5">
        {heading}
        <Icon name="chevron" className="shrink-0 text-brand transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className="px-4 pt-1 pb-5 sm:px-5">{children}</div>
    </details>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn"; title?: string; children: ReactNode }) {
  return (
    <div role="note" className={`rounded-lg px-3.5 py-2.5 text-[13px] ${tone === "warn" ? "bg-warn-tint text-warn" : "bg-tint text-body"}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </div>
  );
}

export function Unavailable({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="panel px-6 py-12 text-center">
      <p className="text-base font-semibold text-ink">{title}</p>
      <div className="mx-auto mt-1 max-w-lg text-muted">{children}</div>
    </div>
  );
}

export type Kpi = {
  label: string;
  value: Num;
  previous?: Num;
  format: Format;
  /** Replaces the comparison when the number is not a period metric. */
  note?: string;
  /** Plain-language definition behind the information button. */
  help?: string;
  /** Unit shown after the value, such as "of 16". */
  suffix?: string;
  /** Shows the number alone, without a comparison. */
  valueOnly?: boolean;
  /** For a change that is neither good nor bad. */
  plain?: boolean;
  /** Used by the switched-off report pages. */
  icon?: IconName;
};

/** Solid Acefone blue marks the number that matters most on the page. */
export function KpiCard({ kpi, lead = false, loading = false }: { kpi: Kpi; lead?: boolean; /** Values still on their way show as bars of the same height. */ loading?: boolean }) {
  const { label, value, previous = null, format, note, help, suffix, plain, valueOnly } = kpi;
  const delta = describeDelta(value, previous, format);
  const bar = (size: string) => <span aria-hidden="true" className={`skeleton inline-block rounded-md align-middle ${size} ${lead ? "bg-white/25" : "bg-line"}`} />;
  const quiet = lead ? "text-white/80" : "text-muted";
  const tone = !delta || plain || delta.tone === "neutral" ? "bg-tint text-ink" : delta.tone === "good" ? "bg-good-tint text-good-ink" : "bg-bad-tint text-bad";
  return (
    <div className={`panel px-4 py-3.5 ${lead ? "bg-brand! text-white" : ""}`}>
      <div className={`flex items-center gap-1 text-[13px] font-medium ${lead ? "text-white/90" : "text-body"}`}>
        <p>{label}</p>
        {help && <Info text={help} light={lead} />}
      </div>
      <p className={`mt-1 text-[28px] leading-9 font-semibold tracking-tight tabular-nums ${lead ? "" : value === null ? "text-muted" : "text-ink"}`}>
        {loading && value === null ? bar("h-6 w-24") : formatKpi(value, format)}
        {suffix && !(loading && value === null) && <span className={`ml-1.5 text-sm font-medium tracking-normal ${quiet}`}>{suffix}</span>}
      </p>
      {valueOnly ? null : loading && (value === null || (!note && previous === null)) ? (
        <p className="mt-1 text-xs">{bar("h-4 w-28")}</p>
      ) : note ? (
        <p className={`mt-1 text-xs ${quiet}`}>{note}</p>
      ) : (
        <p className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${quiet}`}>
          {delta ? (
            <>
              <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-semibold ${lead ? `bg-white! ${tone}` : tone}`}>
                {delta.direction && <Icon name={delta.direction} size={11} />}
                {delta.direction && <span className="sr-only">{delta.direction === "up" ? "Up " : "Down "}</span>}
                {delta.text}
              </span>
              <span>from {formatKpi(previous, format)}</span>
            </>
          ) : (
            "No comparison for these dates"
          )}
        </p>
      )}
    </div>
  );
}

export function KpiCards({ items, lead = false, loading = false, className = "" }: { items: Kpi[]; lead?: boolean; loading?: boolean; className?: string }) {
  return (
    <div data-kpis aria-busy={loading || undefined} className={`grid grid-cols-1 gap-3 min-[440px]:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(165px,1fr))] ${className}`}>
      {items.map((kpi, i) => (
        <KpiCard key={kpi.label} kpi={kpi} lead={lead && i === 0} loading={loading} />
      ))}
    </div>
  );
}

/** A chart with a narrower panel beside it. */
export const SidePanel = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">{children}</div>;

const DOTS = { good: "bg-good", bad: "bg-bad", neutral: "bg-brand" };

/** Short factual statements worked out from the selected data. */
export function Insights({ items, wide = false, loading = false }: { items: Insight[]; /** Side by side, for a full-width panel. */ wide?: boolean; loading?: boolean }) {
  return (
    <Section title="What changed">
      {loading ? (
        <SkeletonLines rows={4} />
      ) : items.length === 0 ? (
        <p className="text-muted">There is not enough data in these dates to summarise.</p>
      ) : (
        <ul className={wide ? "grid gap-x-8 gap-y-3.5 md:grid-cols-2 2xl:grid-cols-4" : "space-y-3.5"}>
          {items.map((i) => (
            <li key={i.title} className="flex gap-2.5">
              <span aria-hidden="true" className={`mt-[7px] size-2 shrink-0 rounded-full ${DOTS[i.tone]}`} />
              <div>
                <p className="font-medium text-ink">{i.title}</p>
                <p className="text-[13px] text-muted">{i.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export type Part = { label: string; value: number; color: string };

/** One bar split into parts of a whole, with the numbers beneath it. */
export function SplitBar({ parts, share = false }: { parts: Part[]; share?: boolean }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div>
      <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-canvas">
        {parts.map((p) => p.value > 0 && <span key={p.label} className="transition-[flex-grow] duration-200" style={{ flex: `${p.value} 0 3px`, background: p.color }} />)}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2.5">
        {parts.map((p) => (
          <div key={p.label}>
            <dt className="flex items-center gap-1.5 text-[13px] text-muted">
              <span aria-hidden="true" className="size-2 rounded-full" style={{ background: p.color }} />
              {p.label}
            </dt>
            <dd className="text-lg font-semibold text-ink tabular-nums">
              {p.value.toLocaleString("en-US")}
              {share && total > 0 && <span className="ml-1.5 text-[13px] font-normal text-muted">{((p.value / total) * 100).toFixed(1)}%</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function SkeletonLines({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true" className="skeleton space-y-3.5">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`h-5 rounded-md bg-line ${i % 2 ? "w-4/5" : ""}`} />
      ))}
    </div>
  );
}

/** Without a title it stands in for any report, before the address is known. */
export function Skeleton({ title, cards = 4 }: { title?: string; cards?: number }) {
  return (
    <div aria-busy="true">
      {/* The real title arrives with the report. Without this the browser tab would be blank until then. */}
      {!title && <title>Acefone Dashboard</title>}
      <div className="mb-4 min-h-14">
        {title ? <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1> : <div aria-hidden="true" className="skeleton my-1 h-6 w-52 rounded-md bg-line" />}
        <p role="status" className="skeleton text-[13px] text-muted">
          Loading…
        </p>
      </div>
      <div className={`skeleton grid gap-3 ${cards === 8 ? "grid-cols-2 lg:grid-cols-4" : "min-[440px]:grid-cols-2 xl:grid-cols-4"}`}>
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className={`panel ${cards === 8 ? "h-[104px]" : "h-28"}`} />
        ))}
      </div>
      <div className="skeleton panel mt-4 h-96" />
    </div>
  );
}
