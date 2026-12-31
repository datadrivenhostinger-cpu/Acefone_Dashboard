"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { reloadSnapshot } from "@/app/actions";
import { type Dates, PRESETS, type Preset } from "@/lib/dashboard/ranges";
import { useDownloads } from "./downloads";
import { Icon, type IconName } from "./icons";
import { Segmented } from "./segmented";

const MENU_WIDTH = 256;

/** `list`: the menu holds only choices, so it takes the arrow keys, Home and End, and gives focus back when closed. */
export function Menu({ icon, label, children, busy, list }: { icon: IconName; label: ReactNode; children: (close: () => void) => ReactNode; busy?: boolean; list?: boolean }) {
  const [open, setOpen] = useState(false);
  const [toLeft, setToLeft] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
  const toggle = () => {
    // Opens towards the side with room, so a menu near the left edge is not cut off on a phone.
    const edge = box.current?.closest("main")?.getBoundingClientRect().left ?? 0;
    setToLeft((box.current?.getBoundingClientRect().right ?? 0) - edge >= MENU_WIDTH);
    setOpen(!open);
  };
  const move = (e: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Tab") setOpen(false);
    if (next === undefined) return;
    e.preventDefault();
    all.at(next % all.length)?.focus();
  };
  useEffect(() => {
    if (!open || !list) return;
    const opener = button.current;
    box.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus();
    return () => opener?.focus();
  }, [open, list]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: globalThis.PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" className="control" aria-haspopup={list ? "menu" : undefined} aria-expanded={open} aria-busy={busy} onClick={toggle}>
        <Icon name={icon} size={14} className={busy ? "animate-pulse text-brand" : "text-brand"} />
        {label}
        <Icon name="chevron" size={12} className={`text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role={list ? "menu" : undefined} onKeyDown={list ? move : undefined} className={`menu ${toLeft ? "" : "right-auto left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function useQuery() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (changes: Record<string, string | null>, before?: () => void) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === null) next.delete(name);
      else next.set(name, value);
    }
    // A transition keeps the current figures on screen until the new ones are ready.
    start(() => {
      before?.();
      router.push(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
    });
  };
  return { set, pending };
}

/** Choices stored in the URL. The marker moves at once; the figures follow. */
export function QuerySegmented({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  const { set } = useQuery();
  const [shown, show] = useOptimistic(value);
  return <Segmented label={label} value={shown} options={options} onChange={(next) => set({ [name]: next }, () => show(next))} />;
}

/** A dropdown stored in the URL, so views can be bookmarked and shared. */
export function QuerySelect({ name, label, value, options, icon, clears = [] }: { name: string; label: string; value: string; options: { value: string; label: string }[]; icon?: IconName; clears?: string[] }) {
  const { set, pending } = useQuery();
  return (
    <label className={`control max-w-full transition-opacity ${pending ? "opacity-60" : ""}`}>
      {icon && <Icon name={icon} size={14} className="text-brand" />}
      <span className="font-normal text-muted">{label}</span>
      <select
        value={value}
        onChange={(e) => set({ [name]: e.target.value, ...Object.fromEntries(clears.map((c) => [c, null])) })}
        className="min-w-0 max-w-60 shrink bg-transparent font-medium text-ink outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Tabs({ name, value, options }: { name: string; value: string; options: { value: string; label: string }[] }) {
  const { set } = useQuery();
  const [shown, show] = useOptimistic(value);
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === shown}
          onClick={() => set({ [name]: o.value }, () => show(o.value))}
          className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ${o.value === shown ? "bg-brand text-white" : "text-muted hover:bg-tint hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function DateMenu({ preset, label, dates, coverage, hidden }: { preset: Preset; label: string; dates: Dates; coverage: Dates; hidden: Preset[] }) {
  const { set, pending } = useQuery();
  const [from, setFrom] = useState(dates.start);
  const [to, setTo] = useState(dates.end);
  const wrong = !from || !to || from > to;
  return (
    <Menu icon="calendar" label={label} busy={pending}>
      {(close) => (
        <>
          {(Object.keys(PRESETS) as Preset[])
            .filter((p) => p !== "custom" && !hidden.includes(p))
            .map((p) => (
              <button
                key={p}
                type="button"
                className="menu-item"
                aria-current={p === preset}
                onClick={() => {
                  set({ range: p, from: null, to: null, compare: null });
                  close();
                }}
              >
                {PRESETS[p]}
                {p === preset && <span className="text-brand">✓</span>}
              </button>
            ))}
          <form
            className="mt-1 space-y-2 border-t border-line p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              set({ range: "custom", from, to, compare: null });
              close();
            }}
          >
            <p className="font-medium text-ink">Custom range</p>
            {([["From", from, setFrom], ["To", to, setTo]] as const).map(([text, value, change]) => (
              <label key={text} className="flex items-center justify-between gap-2">
                {text}
                <input type="date" value={value} min={coverage.start} max={coverage.end} onChange={(e) => change(e.target.value)} className="h-8 rounded-md border border-line-strong px-1.5" />
              </label>
            ))}
            {wrong && <p className="text-xs text-bad">Choose a start date on or before the end date.</p>}
            <button type="submit" disabled={wrong} className="h-8 w-full rounded-lg bg-brand font-medium text-white transition-colors duration-150 hover:bg-brand-2 disabled:opacity-50">
              Apply
            </button>
          </form>
        </>
      )}
    </Menu>
  );
}

export function DownloadMenu() {
  const { tables, save } = useDownloads();
  return (
    <Menu icon="download" label="Download">
      {(close) =>
        tables.length === 0 ? (
          <p className="px-2.5 py-2 text-muted">Nothing to download for this selection.</p>
        ) : (
          <>
            <button
              type="button"
              className="menu-item font-medium"
              onClick={() => {
                save("xlsx");
                close();
              }}
            >
              Excel, all tables on this page
            </button>
            <p className="mt-1 border-t border-line px-2.5 pt-2 text-xs text-muted">CSV, one table</p>
            {tables.map((t) => (
              <button
                key={t.id}
                type="button"
                className="menu-item"
                onClick={() => {
                  save("csv", t.id);
                  close();
                }}
              >
                {t.name}
              </button>
            ))}
          </>
        )
      }
    </Menu>
  );
}

export function RefreshButton({ version }: { version: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div className="relative">
      <button
        type="button"
        className="control"
        aria-busy={pending}
        disabled={pending}
        title="Reload the latest saved data"
        onClick={() =>
          start(async () => {
            try {
              const latest = await reloadSnapshot();
              setMessage(!latest ? "No saved data found" : latest.version === version ? "Already up to date" : "New data loaded");
              router.refresh();
            } catch {
              setMessage("Could not reload. Try again.");
            }
          })
        }
      >
        <Icon name="refresh" size={14} className={`text-brand ${pending ? "animate-spin" : ""}`} />
        Refresh
      </button>
      <span role="status">{message && <span className="fade absolute top-11 right-0 z-20 rounded-lg bg-ink px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-pop">{message}</span>}</span>
    </div>
  );
}
