import type { KeywordSlug } from "../keyword-lists";
import type { Num } from "../metrics";
import type { Rank } from "../ranking";
import type { Dates } from "./ranges";

/** One keyword as the browser receives it. Positions are exact; they are rounded only when shown. */
export type KeywordRow = {
  name: string;
  now: Num;
  old: Num;
  /** Positive is better. */
  gain: Num;
  ranks: [now: Rank, old: Rank | null];
  /** Main pages and averages across all pages. Only for the categories that report main page position. */
  pages?: [now: string | null, old: string | null];
  averages?: [now: Num, old: Num];
};
/** Names one exact list of rows, including the data version it must come from. */
export type RowsRequest = { version: string; slug: KeywordSlug; current: Dates; previous: Dates | null; partial: boolean };
