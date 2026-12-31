"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { type ConnectedSource, PAGE_SOURCES, SOURCES } from "@/lib/dashboard/sources";
import { Icon, type IconName } from "./icons";
import { Menu } from "./toolbar";

const Soon = () => <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-muted">Coming soon</span>;

/** Names the source behind the report, and the ones planned for this page. It asks no server for anything. */
export function SourceMenu({ active }: { active: ConnectedSource }) {
  const options = PAGE_SOURCES[usePathname()] ?? [active];
  return (
    <Menu
      icon="database"
      list
      label={
        <span>
          <span className="font-normal text-muted">Source:</span> {SOURCES[active].label}
        </span>
      }
    >
      {(close) =>
        options.map((id) => {
          const { label, name, connected } = SOURCES[id];
          return (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={id === active}
              aria-disabled={!connected}
              className={`menu-item ${connected ? "" : "cursor-not-allowed! opacity-70"}`}
              onClick={() => connected && close()}
            >
              <span>
                <span className="font-medium text-ink">{label}</span>
                {name !== label && <span className="block text-xs text-muted">{name}</span>}
              </span>
              {!connected ? <Soon /> : id === active && <span className="text-brand">✓</span>}
            </button>
          );
        })
      }
    </Menu>
  );
}

const FORMATS: { name: string; icon: IconName }[] = [
  { name: "CSV", icon: "file" },
  { name: "Excel", icon: "table" },
  { name: "PDF", icon: "report" },
];

/** Placeholder until exports are switched on in config/features.json. It makes no file. */
export function DownloadSoonMenu() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div>
      <Menu icon="download" label="Download" list>
        {(close) =>
          FORMATS.map(({ name, icon }) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setMessage(`${name} download is coming soon`);
                close();
              }}
            >
              <span className="flex items-center gap-2 whitespace-nowrap">
                <Icon name={icon} size={14} className="text-brand" />
                Download {name}
              </span>
              <Soon />
            </button>
          ))
        }
      </Menu>
      <span role="status">{message && <span className="fade fixed inset-x-0 bottom-6 z-40 mx-auto w-fit rounded-lg bg-ink px-3 py-2 text-[13px] text-white shadow-pop">{message}</span>}</span>
    </div>
  );
}
