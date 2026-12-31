"use client";

import { useState } from "react";
import { exactNote, formatValue, pageName } from "@/lib/dashboard/format";
import { Icon } from "./icons";
import { Segmented } from "./segmented";
import { Section } from "./ui";

export type Mover = { name: string; now: number; before: number; /** Positive is always better. */ change: number; percent?: number | null; /** A short second line under the name, with more on hover. */ line?: { text: string; title: string } };
type Props = {
  /** What moved, such as "keywords" or "pages". */
  noun: "keywords" | "pages";
  measure: "rank" | "count";
  /** One line on what Gain and Loss mean here. */
  meaning: { gain: string; loss: string };
  gain: Mover[];
  loss: Mover[];
  /** Set when there is no period to compare with. */
  unavailable?: string | null;
  /** Full sizes, when `gain` and `loss` hold only the first rows. */
  totals?: { gain: number; loss: number };
  /** Fetches the remaining rows before more are shown. */
  onMore?: () => Promise<void>;
  note?: string;
  className?: string;
};
const FIRST = 6;

/** One table for both directions. The toggle swaps the title, count, rows and colour together. */
export function GainLoss({ noun, measure, meaning, gain, loss, unavailable, totals, onMore, note, className }: Props) {
  const [side, setSide] = useState<"gain" | "loss">("gain");
  const [size, setSize] = useState(FIRST);
  const rows = side === "gain" ? gain : loss;
  const up = side === "gain";
  const count = totals?.[side] ?? rows.length;
  const shown = rows.slice(0, size);
  const keywords = noun === "keywords";
  return (
    <Section
      title={`${noun === "keywords" ? "Keyword" : "Page"} ${up ? "gain" : "loss"}`}
      note={unavailable ? undefined : `${count} ${count === 1 ? noun.slice(0, -1) : noun}`}
      className={className}
      aside={
        !unavailable && (
          <Segmented
            label="Show gain or loss"
            value={side}
            options={[
              { value: "gain", label: "Gain" },
              { value: "loss", label: "Loss" },
            ]}
            onChange={(next) => {
              setSide(next);
              setSize(FIRST);
            }}
          />
        )
      }
    >
      {unavailable ? (
        <p className="text-muted">{unavailable}</p>
      ) : (
        <div key={side} className="rise" data-side={side}>
          <p className="mb-1 text-[13px] text-muted">{meaning[side]}</p>
          {rows.length === 0 ? (
            <p className="py-8 text-center text-muted">
              No {noun} {up ? "gained" : "lost"} in this period.
            </p>
          ) : (
            <table className="w-full table-fixed text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th scope="col" className="py-2 font-medium">
                    {noun === "keywords" ? "Keyword" : "Page"}
                  </th>
                  {keywords ? (
                    ["Current", "Previous"].map((label) => (
                      <th key={label} scope="col" className="w-[56px] py-2 text-right font-medium sm:w-[72px]">
                        {label}
                      </th>
                    ))
                  ) : (
                    <th scope="col" className="w-[92px] py-2 text-right font-medium min-[400px]:w-[124px]">
                      Before → now
                    </th>
                  )}
                  <th scope="col" className={`py-2 text-right font-medium ${keywords ? "w-[60px] sm:w-[78px]" : "w-[78px]"}`}>
                    Change
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.name} className="border-b border-line last:border-0">
                    <td className="py-2 pr-2">
                      <span className={`block font-medium text-ink ${keywords ? "break-words" : "truncate"}`} title={r.name}>
                        {noun === "pages" ? pageName(r.name) : r.name}
                      </span>
                      {noun === "pages" && (
                        <span className="block truncate text-xs text-muted" title={r.name}>
                          {r.name}
                        </span>
                      )}
                      {r.line && (
                        <span className="block truncate text-xs text-muted" title={r.line.title}>
                          {r.line.text}
                        </span>
                      )}
                    </td>
                    {keywords ? (
                      <>
                        <td className="py-2 text-right font-medium text-ink tabular-nums" title={exactNote(r.now, "rank")}>
                          {formatValue(r.now, measure)}
                        </td>
                        <td className="py-2 text-right text-muted tabular-nums" title={exactNote(r.before, "rank")}>
                          {formatValue(r.before, measure)}
                        </td>
                      </>
                    ) : (
                      <td className="py-2 text-right tabular-nums">
                        <span className="text-muted">{formatValue(r.before, measure)} → </span>
                        <span className="font-medium text-ink">{formatValue(r.now, measure)}</span>
                      </td>
                    )}
                    <td title={measure === "rank" ? exactNote(r.change, "rank_change") : undefined} className={`py-2 text-right font-semibold tabular-nums ${up ? "text-good-ink" : "text-bad"}`}>
                      <span className="inline-flex items-center gap-0.5">
                        <Icon name={up ? "up" : "down"} size={12} />
                        <span className="sr-only">{up ? "Better by " : "Worse by "}</span>
                        {measure === "rank" && Math.abs(r.change) < 1 ? "<1" : formatValue(Math.abs(r.change), measure)}
                      </span>
                      {r.percent !== undefined && <span className="block text-xs font-normal text-muted">{r.percent === null ? "from zero" : formatValue(r.percent, "pct_change")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {count > FIRST && (
            <p className="mt-2 flex gap-4 text-[13px] font-medium text-brand">
              {size < count && (
                <button type="button" className="hover:underline" onClick={async () => {
                  await onMore?.();
                  setSize(size + 10);
                }}>
                  Show {Math.min(10, count - size)} more
                </button>
              )}
              {size > FIRST && (
                <button type="button" className="hover:underline" onClick={() => setSize(FIRST)}>
                  Show less
                </button>
              )}
            </p>
          )}
          {note && <p className="mt-2 text-xs text-muted">{note}</p>}
        </div>
      )}
    </Section>
  );
}
