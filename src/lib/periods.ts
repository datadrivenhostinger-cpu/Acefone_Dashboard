import { addDays } from "./dates";

/** "week" runs Monday to Sunday. "week_sun_sat" matches the client's older GA4 reports. */
export type PeriodType = "week" | "month" | "week_sun_sat";
export type Period = {
  type: PeriodType;
  start: string;
  /** Calendar end of the period, even when data stops earlier. */
  end: string;
  /** Last date with data inside the period. */
  dataEnd: string;
  status: "complete" | "partial";
};

export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

export function sundayOf(date: string): string {
  return addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
}

export function periodStart(type: PeriodType, date: string): string {
  if (type === "month") return `${date.slice(0, 7)}-01`;
  return type === "week" ? mondayOf(date) : sundayOf(date);
}

export function periodEnd(type: PeriodType, start: string): string {
  if (type !== "month") return addDays(start, 6);
  const [y, m] = start.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Periods that begin inside the range. A leading period cut off by the range start is left out. */
export function periodsIn(type: PeriodType, start: string, end: string): Period[] {
  const out: Period[] = [];
  let at = periodStart(type, start);
  if (at < start) at = addDays(periodEnd(type, at), 1);
  while (at <= end) {
    const last = periodEnd(type, at);
    out.push({
      type,
      start: at,
      end: last,
      dataEnd: last <= end ? last : end,
      status: last <= end ? "complete" : "partial",
    });
    at = addDays(last, 1);
  }
  return out;
}

/** GA4 isoYearIsoWeek ("202540"), yearWeek or yearMonth ("202510") to the period's first date. */
export function ga4PeriodStart(type: PeriodType, value: string): string {
  if (!/^\d{6}$/.test(value)) throw new Error(`Unexpected GA4 period value "${value}".`);
  const year = value.slice(0, 4);
  const n = Number(value.slice(4));
  if (type === "month") return `${year}-${value.slice(4)}-01`;
  // 4 January is always in ISO week 1. In yearWeek, 1 January is always in week 1 and weeks start on Sunday.
  const first = type === "week" ? mondayOf(`${year}-01-04`) : sundayOf(`${year}-01-01`);
  return addDays(first, (n - 1) * 7);
}

export function ga4Date(value: string): string {
  if (!/^\d{8}$/.test(value)) throw new Error(`Unexpected GA4 date "${value}".`);
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
}

/** Whole Sunday-Saturday weeks only; GA4 splits the ones that contain 1 January. */
export function sunSatWeeks(start: string, end: string): Period[] {
  return periodsIn("week_sun_sat", start, end).filter((w) => w.status === "complete");
}

export function crossesNewYear(week: Period): boolean {
  return week.start.slice(0, 4) !== week.end.slice(0, 4);
}
