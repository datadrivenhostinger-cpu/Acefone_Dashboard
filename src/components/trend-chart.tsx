"use client";

import { type KeyboardEvent, type PointerEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Bucket, Granularity, TrendData } from "@/lib/dashboard/calc";
import { areaPath, axis, COLORS, indexed, type Point, smoothPath } from "@/lib/dashboard/chart";
import { type Format, formatKpi, formatValue } from "@/lib/dashboard/format";
import { formatDate, formatDay, formatMonth, formatRange } from "@/lib/dashboard/ranges";
import { Segmented } from "./segmented";
import { Section } from "./ui";

export type Metric = { key: string; label: string; format: Format; color?: string };
/** Whole reporting periods, such as 30-day reports that overlap. Each point sits at its last day. */
export type Reports = { label: string; note: string; buckets: Bucket[] };
type Grouping = Granularity | "report";
type Props = {
  title: string;
  note?: string;
  /** Extra control beside the grouping toggle. */
  aside?: ReactNode;
  metrics: Metric[];
  /** Daily, weekly and monthly points. Leave out when only whole reports are meaningful. */
  data?: TrendData;
  initial?: Grouping;
  reports?: Reports;
  /** What a daily, weekly or monthly point means, when the metric needs explaining. */
  pointNote?: string;
  /** Starts with every metric shown. */
  startWithAll?: boolean;
  /** What Compare all draws, when showing every metric would count things twice. */
  compare?: string[];
};

/** For both ways of showing a Google position, a lower number is better. */
const isPlace = (format: Format) => format === "position" || format === "rank";
const HEIGHT = 290;
const PAD = { top: 14, right: 12, bottom: 28, left: 46 };
const NAMES: Record<Grouping, string> = { day: "Daily", week: "Weekly", month: "Monthly", report: "Reports" };
const ALL = "all";
const colorOf = (m: Metric, i: number) => m.color ?? COLORS[i % COLORS.length];
const compact = new Intl.NumberFormat("en-US", { notation: "compact" });

const bucketName = (b: Bucket, g: Grouping) => (g === "day" ? formatDate(b.start) : g === "month" && b.whole ? formatMonth(b.start) : formatRange(b));
const tick = (b: Bucket, g: Grouping) => (g === "report" ? formatDay(b.end) : g === "month" ? `${formatDay(b.start).slice(0, 3)} ${b.start.slice(2, 4)}` : formatDay(b.start));

/** One curve and its fill. When the same dates get a new scale, the curve glides there instead of jumping. */
function Series({ points, floor, color }: { points: Point[]; floor: number; color: string }) {
  const id = useId();
  const line = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const last = useRef<Point[] | null>(null);
  useLayoutEffect(() => {
    const from = last.current;
    const draw = (now: Point[]) => {
      line.current?.setAttribute("d", smoothPath(now));
      area.current?.setAttribute("d", areaPath(now, floor));
      last.current = now;
    };
    const same = from?.length === points.length && points.every((p, i) => (p === null ? from[i] === null : from[i] !== null && Math.abs(p[0] - from[i][0]) < 0.5));
    if (!from || !same || matchMedia("(prefers-reduced-motion: reduce)").matches) return draw(points);
    const began = performance.now();
    let frame = 0;
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - began) / 230));
      const ease = 1 - (1 - t) ** 3;
      draw(points.map((p, i) => p && [p[0], from[i]![1] + (p[1] - from[i]![1]) * ease]));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    step(began);
    return () => cancelAnimationFrame(frame);
  }, [points, floor]);
  return (
    <g className="fade">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={0.2} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path ref={area} d={areaPath(points, floor)} fill={`url(#${id})`} />
      <path ref={line} d={smoothPath(points)} fill="none" stroke={color} strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

export function TrendChart({ title, note, aside, metrics, data, initial = "day", startWithAll = false, compare, reports, pointNote }: Props) {
  const [grouping, setGrouping] = useState(initial);
  const [chosen, setChosen] = useState(startWithAll ? ALL : metrics[0].key);
  const [hover, setHover] = useState<number | null>(null);
  const [measured, setWidth] = useState<number | null>(null);
  const width = measured ?? 760;
  const box = useRef<HTMLDivElement>(null);

  // While a page is still loading the box is hidden and has no width, so a zero is never used.
  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(Math.max(240, element.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // One full week or month would be a single dot, so a grouping needs at least two to be offered.
  const groupings: Grouping[] = [
    ...(reports && (!data || reports.buckets.length > 1) ? (["report"] as const) : []),
    ...(["day", "week", "month"] as const).filter((g) => data && (g === "day" || data[g].filter((b) => b.whole).length > 1)),
  ];
  const granularity = groupings.includes(grouping) ? grouping : data ? "day" : "report";
  const everything = granularity === "report" ? reports!.buckets : data![granularity];
  // A week or month cut short by the chosen dates would look like a sudden drop.
  const { charted, short } = useMemo(() => {
    const whole = everything.filter((b) => b.whole);
    return whole.length > 0 ? { charted: whole, short: everything.filter((b) => !b.whole) } : { charted: everything, short: [] };
  }, [everything]);

  // Metrics can differ between pages of the same shape, so an unknown choice falls back to the first.
  const all = chosen === ALL && metrics.length > 1;
  const one = metrics.find((m) => m.key === chosen) ?? metrics[0];

  const chart = useMemo(() => {
    const shown = all ? (compare ? metrics.filter((m) => compare.includes(m.key)) : metrics) : [one];
    const isIndexed = all && new Set(shown.map((m) => m.format)).size > 1;
    const isPosition = !isIndexed && isPlace(shown[0].format);
    const values = shown.map((m) => {
      const raw = charted.map((b) => b.values[m.key] ?? null);
      return isIndexed ? indexed(raw, isPlace(m.format)) : raw;
    });
    const ticks = axis(values.flat(), !isPosition, isIndexed || shown[0].format === "count" || shown[0].format === "rank");
    const [low, high] = [ticks[0], ticks.at(-1)!];
    const inner = { w: width - PAD.left - PAD.right, h: HEIGHT - PAD.top - PAD.bottom };
    const n = charted.length;
    const x = (i: number) => PAD.left + (n === 1 ? inner.w / 2 : (inner.w * i) / (n - 1));
    // Position 1 is the best result, so it sits at the top.
    const y = (v: number) => {
      const share = (v - low) / (high - low);
      return PAD.top + inner.h * (isPosition ? share : 1 - share);
    };
    return {
      isIndexed,
      isPosition,
      ticks: ticks.map((t) => ({ t, y: y(t) })),
      floor: PAD.top + inner.h,
      inner,
      n,
      x,
      empty: values.flat().every((v) => v === null),
      series: shown.map((m, s) => ({ ...m, color: colorOf(m, metrics.indexOf(m)), points: values[s].map((v, i): Point => (v === null ? null : [x(i), y(v)])) })),
    };
  }, [all, one, metrics, compare, charted, width]);

  const { isIndexed, isPosition, ticks, floor, inner, n, x, empty, series } = chart;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(inner.w / 74))));
  const at = hover !== null && hover < n ? hover : null;
  const single = series.length === 1;

  const move = (event: PointerEvent<SVGSVGElement>) => {
    const share = (event.clientX - event.currentTarget.getBoundingClientRect().left - PAD.left) / inner.w;
    setHover(Math.min(n - 1, Math.max(0, Math.round(share * (n - 1)))));
  };
  const key = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, h === null ? (step > 0 ? 0 : n - 1) : h + step)));
  };
  const label = (t: number) => (isIndexed || series[0].format === "count" ? compact.format(t) : series[0].format === "percent" ? `${Number((t * 100).toFixed(2))}%` : String(t));
  const TIP = 216;
  const tipLeft = at === null ? 0 : x(at) > width / 2 ? Math.max(0, x(at) - TIP - 14) : Math.min(width - TIP, x(at) + 14);

  return (
    <Section
      title={title}
      note={note}
      aside={
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {aside}
          {groupings.length > 1 && <Segmented
            label="Group by"
            value={granularity}
            options={groupings.map((value) => ({ value, label: value === "report" ? reports!.label : NAMES[value] }))}
            onChange={(g) => {
              setGrouping(g);
              setHover(null);
            }}
          />}
        </div>
      }
    >
      {metrics.length > 1 && (
        <div role="group" aria-label="Metric" className="mb-3 flex flex-wrap gap-1.5">
          {[...metrics, { key: ALL, label: "Compare all" } as Metric].map((m, i) => {
            const on = m.key === ALL ? all : !all && one.key === m.key;
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={on}
                onClick={() => setChosen(m.key)}
                className={`inline-flex h-8 max-w-64 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors duration-200 ${on ? "border-brand bg-tint text-brand" : "border-line bg-white text-body hover:border-line-strong hover:text-ink"}`}
              >
                {m.key !== ALL && <span className="size-2 shrink-0 rounded-full" style={{ background: colorOf(m, i) }} />}
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div ref={box} className="relative" style={{ height: HEIGHT }}>
        {empty ? (
          <p className="grid h-full place-items-center text-muted">No data was recorded for this selection.</p>
        ) : (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            tabIndex={0}
            data-chart={isIndexed ? "indexed" : "raw"}
            aria-label={`${NAMES[granularity]} ${series.map((s) => s.label).join(", ")}. Use the arrow keys to read values.`}
            onPointerMove={move}
            onPointerLeave={() => setHover(null)}
            onKeyDown={key}
            onBlur={() => setHover(null)}
            // Shown only at its real width, so it never appears at one size and jumps to another.
            className={`block max-w-full touch-pan-y rounded transition-opacity duration-200 ${measured === null ? "opacity-0" : ""}`}
          >
            {ticks.map(({ t, y }) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} stroke={isIndexed && t === 100 ? "var(--color-line-strong)" : "#edf1f7"} />
                <text x={PAD.left - 9} y={y + 4} textAnchor="end" fontSize={11.5} fill="var(--color-muted)">
                  {label(t)}
                </text>
              </g>
            ))}
            {charted.map((b, i) =>
              i % every === 0 ? (
                <text key={b.start} x={x(i)} y={HEIGHT - 7} textAnchor={n > 1 && i === n - 1 ? "end" : "middle"} fontSize={11.5} fill="var(--color-muted)">
                  {tick(b, granularity)}
                </text>
              ) : null,
            )}
            {at !== null && <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={floor} stroke="var(--color-line-strong)" />}
            {[...series].reverse().map((s) => (
              <Series key={`${granularity}|${s.key}`} points={s.points} floor={floor} color={s.color} />
            ))}
            {series.map((s) =>
              s.points.map((p, i) =>
                // A point between two gaps has no line to sit on, so it always needs a dot.
                p && (at === i || (!s.points[i - 1] && !s.points[i + 1]) || (single && n <= 16)) ? (
                  <circle key={`${chosen}|${s.key}|${charted[i].start}`} cx={p[0]} cy={p[1]} r={at === i ? 4.5 : 3} fill={at === i ? s.color : "#fff"} stroke={at === i ? "#fff" : s.color} strokeWidth={2} />
                ) : null,
              ),
            )}
          </svg>
        )}
        {at !== null && !empty && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 left-0 z-10 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-pop transition-transform duration-150 ease-out"
            style={{ width: TIP, transform: `translateX(${tipLeft}px)` }}
          >
            <p className="mb-1 font-semibold text-ink">
              {bucketName(charted[at], granularity)}
              {!charted[at].whole && ` (${charted[at].days} days)`}
            </p>
            {series.map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-3 py-px">
                <span className="flex min-w-0 items-center gap-1.5 text-muted">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="truncate">{s.label}</span>
                </span>
                <span className="font-semibold text-ink tabular-nums">{formatValue(charted[at].values[s.key] ?? null, s.format)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="mt-1.5 space-y-0.5 text-xs text-muted">
        {isIndexed && (
          <p>
            Indexed view: 100 is each metric&apos;s own average for these dates, so different units can share one chart. Hover to see actual values.
            {series.some((s) => isPlace(s.format)) && " For Google position a lower number is better, so its line is flipped: up is an improvement."}
          </p>
        )}
        {isPosition && <p>A lower position is better, and position 1 is at the top. A rising line is an improvement.</p>}
        {granularity === "report" ? <p>{reports!.note}</p> : pointNote && <p>{pointNote}</p>}
        {short.length > 0 && (
          <p>
            Only full {granularity === "week" ? "Monday–Sunday weeks" : "calendar months"} are drawn. Left out: {short.map((b) => `${formatRange(b)}`).join("; ")}.
          </p>
        )}
      </div>
    </Section>
  );
}

export type Slice = { label: string; value: number; color?: string };

/** Parts of one whole. Every slice must share the same denominator. */
export function Donut({ slices, unit }: { slices: Slice[]; unit: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const [active, setActive] = useState<number | null>(null);
  if (total === 0) return <p className="grid h-44 place-items-center text-muted">No {unit} in this period.</p>;
  const R = 64;
  const around = 2 * Math.PI * R;
  const starts = slices.map((_, i) => slices.slice(0, i).reduce((a, s) => a + s.value, 0));
  const focus = active === null ? null : slices[active];
  const color = (i: number) => slices[i].color ?? COLORS[i];
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
      <svg width={164} height={164} viewBox="0 0 164 164" role="img" aria-label={slices.map((s) => `${s.label} ${((s.value / total) * 100).toFixed(1)}%`).join(", ")}>
        <g transform="rotate(-90 82 82)">
          {slices.map((s, i) => {
            const length = (s.value / total) * around;
            return s.value > 0 ? (
              <circle
                key={s.label}
                cx={82}
                cy={82}
                r={R}
                fill="none"
                stroke={color(i)}
                strokeWidth={active === i ? 22 : 18}
                strokeDasharray={`${Math.max(0.75, length - 2)} ${around}`}
                strokeDashoffset={-(starts[i] / total) * around}
                className="transition-[stroke-width,stroke-dasharray,stroke-dashoffset] duration-200"
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
              />
            ) : null;
          })}
        </g>
        <text x={82} y={83} textAnchor="middle" fontSize={21} fontWeight={600} fill="var(--color-ink)">
          {formatKpi(focus?.value ?? total, "count")}
        </text>
        <text x={82} y={100} textAnchor="middle" fontSize={11.5} fill="var(--color-muted)">
          {focus?.label ?? unit}
        </text>
      </svg>
      <ul className="min-w-48 flex-1 space-y-0.5 text-[13px]">
        {slices.map((s, i) => (
          <li key={s.label} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)} className={`flex items-center gap-2 rounded-md px-2 py-1 transition-colors duration-150 ${active === i ? "bg-tint" : ""}`}>
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: color(i) }} />
            <span className="flex-1 text-ink">{s.label}</span>
            <span className="font-medium text-ink tabular-nums">{formatValue(s.value, "count")}</span>
            <span className="w-12 text-right text-muted tabular-nums">{((s.value / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
