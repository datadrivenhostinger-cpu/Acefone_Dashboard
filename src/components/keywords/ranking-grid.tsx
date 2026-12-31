"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import type { RankingCard as Card } from "@/lib/dashboard/data";
import type { RowsRequest } from "@/lib/dashboard/keyword-rows";
import { type GroupId, GROUPS } from "@/lib/ranking";
import { Icon } from "../icons";
import { Info } from "../ui";
import { useKeywordRows } from "./use-rows";

const importDrawer = () => import("./ranking-drawer");
/** Its code is fetched when a card is pointed at, focused or pressed, never with the page. */
const RankingDrawer = dynamic(importDrawer, { ssr: false });

const TONES = { good: "bg-good-tint text-good-ink", bad: "bg-bad-tint text-bad", neutral: "bg-tint text-ink" };

function RankingCard({ card: { id, now, old, tone }, lead, onOpen, onReady }: { card: Card; lead: boolean; onOpen: () => void; onReady: () => void }) {
  const change = old === null ? null : now - old;
  const quiet = lead ? "text-white/80" : "text-muted";
  return (
    <div data-group={id} className={`panel group/card px-4 py-3 transition-shadow duration-150 focus-within:shadow-pop hover:shadow-pop ${lead ? "bg-brand! text-white" : ""}`}>
      <div className={`flex items-center gap-1 text-[13px] font-medium ${lead ? "text-white/90" : "text-body"}`}>
        {/* The button covers the whole card; the information button sits above it. */}
        <button type="button" aria-haspopup="dialog" aria-label={`${GROUPS[id].label}: ${now} keywords. Show them`} onClick={onOpen} onPointerEnter={onReady} onFocus={onReady} className="rounded-xl text-left outline-offset-0 after:absolute after:inset-0 after:rounded-xl">
          {GROUPS[id].label}
        </button>
        <span className="z-10 has-[:focus]:z-20 hover:z-20">
          <Info text={GROUPS[id].help} light={lead} />
        </span>
        <Icon name="chevron" size={13} className={`ml-auto shrink-0 -rotate-90 opacity-50 transition-opacity duration-150 group-hover/card:opacity-100 ${quiet}`} />
      </div>
      <p className={`mt-0.5 text-[26px] leading-8 font-semibold tracking-tight tabular-nums ${lead ? "" : "text-ink"}`}>{now}</p>
      <p className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${quiet}`}>
        {change === null ? (
          "No comparison for these dates"
        ) : (
          <>
            <span data-tone={tone} className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-semibold tabular-nums ${lead ? "bg-white!" : ""} ${TONES[tone]}`}>
              {change !== 0 && <Icon name={change > 0 ? "up" : "down"} size={11} />}
              {change === 0 ? "No change" : `${change > 0 ? "+" : "−"}${Math.abs(change)}`}
            </span>
            <span>Previous {old}</span>
          </>
        )}
      </p>
    </div>
  );
}

/** Eight cards, each opening the keywords it counts. */
export function RankingGrid({ cards, request, period, comparison }: { cards: Card[]; request: RowsRequest; period: string; comparison: string | null }) {
  const [group, setGroup] = useState<GroupId | null>(null);
  const [open, setOpen] = useState(false);
  const load = useKeywordRows(request);
  const ready = useCallback(() => void importDrawer(), []);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <div data-kpis className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((card, i) => (
          <RankingCard
            key={card.id}
            card={card}
            lead={i === 0}
            onReady={ready}
            onOpen={() => {
              setGroup(card.id);
              setOpen(true);
            }}
          />
        ))}
      </div>
      {group && <RankingDrawer group={group} count={cards.find((c) => c.id === group)!.now} open={open} period={period} comparison={comparison} load={load} onClose={close} />}
    </>
  );
}
