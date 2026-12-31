import type { Num } from "../metrics";

/** Validated for colour-vision differences on white, in this order. Each series keeps its colour. */
export const COLORS = ["#0036d9", "#0891b2", "#b8741a", "#8b3fc7", "#d6336c"];

/** Round axis steps covering the values. Counts start at zero; positions and CTR do not have to. */
export function axis(values: Num[], fromZero: boolean, whole: boolean): number[] {
  const real = values.filter((v): v is number => v !== null);
  if (real.length === 0) return [0, 1];
  let low = fromZero ? 0 : Math.min(...real);
  let high = Math.max(...real);
  if (high === low) {
    high = low + (Math.abs(low) || 1) * 0.5;
    if (!fromZero) low = Math.max(0, low - (high - low));
  }
  const raw = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  if (whole) step = Math.max(1, Math.ceil(step));
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

export type Point = [x: number, y: number] | null;

/** Runs of neighbouring points. A missing value ends a run, so nothing is drawn across a gap. */
function runs(points: Point[]): [number, number][][] {
  const out: [number, number][][] = [];
  let open = false;
  for (const p of points) {
    if (p) {
      if (open) out.at(-1)!.push(p);
      else out.push([p]);
    }
    open = p !== null;
  }
  return out;
}

/**
 * Monotone cubic curve (Fritsch-Carlson). It passes through every point and never goes
 * above or below the two values it joins, so it cannot invent a peak or a negative value.
 */
function curve(run: [number, number][]): string {
  const n = run.length;
  const slope = run.slice(1).map((p, i) => (p[1] - run[i][1]) / (p[0] - run[i][0]));
  const tangent = run.map((_, i) => {
    if (i === 0) return slope[0] ?? 0;
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    if (a * b <= 0) return 0;
    const [before, after] = [run[i][0] - run[i - 1][0], run[i + 1][0] - run[i][0]];
    return (3 * (before + after)) / ((2 * after + before) / a + (after + 2 * before) / b);
  });
  const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  let path = at(...run[0]);
  for (let i = 1; i < n; i++) {
    const [[x0, y0], [x1, y1]] = [run[i - 1], run[i]];
    const third = (x1 - x0) / 3;
    // The end tangents are held to three times the slope, the limit for a monotone curve.
    const hold = (t: number) => (Math.abs(t) > 3 * Math.abs(slope[i - 1]) ? 3 * slope[i - 1] : t);
    path += `C${at(x0 + third, y0 + hold(tangent[i - 1]) * third)} ${at(x1 - third, y1 - hold(tangent[i]) * third)} ${at(x1, y1)}`;
  }
  return path;
}

export const smoothPath = (points: Point[]): string => runs(points).map((run) => `M${curve(run)}`).join("");

export const areaPath = (points: Point[], floor: number): string =>
  runs(points)
    .filter((run) => run.length > 1)
    .map((run) => `M${curve(run)}L${run.at(-1)![0].toFixed(1)} ${floor}L${run[0][0].toFixed(1)} ${floor}Z`)
    .join("");

/**
 * Puts metrics with different units on one scale: 100 is the metric's own average over the chart.
 * Positions are inverted, so a higher line is better for every metric.
 */
export function indexed(values: Num[], lowerIsBetter: boolean): Num[] {
  const real = values.filter((v): v is number => v !== null);
  const average = real.reduce((a, v) => a + v, 0) / real.length;
  return values.map((v) => (v === null ? null : average === 0 ? 0 : lowerIsBetter ? (average / v) * 100 : (v / average) * 100));
}
