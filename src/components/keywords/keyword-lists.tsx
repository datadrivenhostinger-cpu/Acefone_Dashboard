"use client";

import { useState } from "react";
import { SAME_POSITION } from "@/lib/dashboard/format";
import type { KeywordRow, RowsRequest } from "@/lib/dashboard/keyword-rows";
import { GainLoss, type Mover } from "../gain-loss";
import { Section } from "../ui";
import { changedPage, KeywordTable } from "./keyword-table";
import { LazyRows } from "./lazy-rows";
import { useKeywordRows } from "./use-rows";

const toMover = (r: KeywordRow): Mover => {
  const changed = changedPage(r);
  return { name: r.name, now: r.now!, before: r.old!, change: r.gain!, ...(changed ? { line: { text: "Main page changed", title: changed } } : {}) };
};
type Moves = { gain: KeywordRow[]; loss: KeywordRow[] };

/** Gain and Loss for keywords. The page brings the first rows; the rest arrive with "Show more". */
export function KeywordMoves({ first, totals, request, unavailable }: { first: Moves; totals: { gain: number; loss: number }; request: RowsRequest; unavailable: string | null }) {
  const load = useKeywordRows(request);
  const [all, setAll] = useState<Moves | null>(null);
  const shown = all ?? first;
  return (
    <GainLoss
      noun="keywords"
      measure="rank"
      meaning={{ gain: "Moved closer to the top of Google results.", loss: "Moved further down Google results." }}
      gain={shown.gain.map(toMover)}
      loss={shown.loss.map(toMover)}
      totals={totals}
      onMore={async () => {
        if (all) return;
        const rows = await load();
        setAll({ gain: rows.filter((r) => r.gain !== null && r.gain >= SAME_POSITION), loss: rows.filter((r) => r.gain !== null && r.gain <= -SAME_POSITION) });
      }}
      unavailable={unavailable}
      note="Positions are rounded; changes use the exact averages."
    />
  );
}

/** The whole category. Its rows are fetched when the section is first opened. */
export function AllKeywords({ count, list, request, note }: { count: number; list: string; request: RowsRequest; note: string }) {
  const [opened, setOpened] = useState(false);
  const load = useKeywordRows(request);
  return (
    <Section title="View all keywords" note={`${count} in ${list}`} open={false} onOpen={() => setOpened(true)}>
      {opened && <LazyRows load={load}>{(rows) => <KeywordTable id="keywords" name="All keywords" rows={rows} search="Search keywords" pageSize={10} note={note} reasons />}</LazyRows>}
    </Section>
  );
}
