"use client";

import { useEffect, useRef } from "react";
import type { KeywordRow } from "@/lib/dashboard/keyword-rows";
import { type GroupId, GROUPS, inGroup } from "@/lib/ranking";
import { Icon } from "../icons";
import { KeywordTable } from "./keyword-table";
import { LazyRows } from "./lazy-rows";

type Props = { group: GroupId; count: number; open: boolean; period: string; comparison: string | null; load: () => Promise<KeywordRow[]>; onClose: () => void };

function NotRankingNote({ rows }: { rows: KeywordRow[] }) {
  const outside = rows.filter((r) => r.ranks[0] === "outside").length;
  return (
    <p className="mb-3 rounded-lg bg-tint px-3.5 py-2.5 text-[13px]">
      {rows.length - outside} with no observed ranking: Google reported no appearance in these dates. {outside} outside the top 100: Google showed Acefone, but after position 100 on average.
    </p>
  );
}

/**
 * The keywords behind one ranking card. A native modal dialog handles Escape, keeps the keyboard inside
 * and gives focus back to the card. The page underneath, its dates and its scroll position stay as they are.
 */
export default function RankingDrawer({ group, count, open, period, comparison, load, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && !dialog.current!.open) {
      dialog.current!.showModal();
      body.current!.scrollTop = 0;
    } else if (!open) dialog.current!.close();
  }, [open]);
  const { label, help } = GROUPS[group];
  return (
    <dialog ref={dialog} aria-labelledby="ranking-drawer-title" className="drawer" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="ranking-drawer-title" className="text-lg font-semibold text-ink">
              {label}
            </h2>
            <p className="text-[13px] text-muted">
              {count} {count === 1 ? "keyword" : "keywords"} · {period}
              {comparison && `, compared with ${comparison}`}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-muted transition-colors duration-150 hover:bg-tint hover:text-ink">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div ref={body} className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          <p className="mb-3 text-[13px] text-muted">{help}</p>
          {count === 0 ? (
            <p className="py-12 text-center text-muted">No keywords are in this group for these dates.</p>
          ) : (
            <LazyRows load={load} active={open}>
              {(all) => {
                const rows = all.filter((r) => inGroup(group, r.ranks[0]));
                return (
                  <>
                    {group === "notRanking" && <NotRankingNote rows={rows} />}
                    <KeywordTable key={group} id="ranking-group" name={`${label} keywords`} rows={rows} search="Search keywords" pageSize={200} reasons={group === "notRanking" || group === "total"} />
                  </>
                );
              }}
            </LazyRows>
          )}
        </div>
      </div>
    </dialog>
  );
}
