export type Num = number | null;
export type GscSums = { clicks: number; impressions: number; positionWeight: number };
export type GscValues = { clicks: Num; impressions: Num; ctr: Num; position: Num };

/** Position is weighted by impressions; CTR is always total clicks over total impressions. */
export function aggregateGsc(
  rows: { clicks: number; impressions: number; position: Num }[],
): GscValues {
  if (rows.length === 0) return { clicks: null, impressions: null, ctr: null, position: null };
  let clicks = 0;
  let impressions = 0;
  let weight = 0;
  let positioned = true;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    if (row.position === null) positioned = false;
    else weight += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: ratio(clicks, impressions),
    position: positioned ? ratio(weight, impressions) : null,
  };
}

export function ratio(part: Num, whole: Num): Num {
  return part === null || whole === null || whole === 0 ? null : part / whole;
}

export function change(current: Num, previous: Num): { absolute: Num; percent: Num } {
  if (current === null || previous === null) return { absolute: null, percent: null };
  const absolute = current - previous;
  return { absolute, percent: ratio(absolute, previous) };
}

/** Positive means the ranking got better. */
export function positionImprovement(current: Num, previous: Num): Num {
  return current === null || previous === null ? null : previous - current;
}
