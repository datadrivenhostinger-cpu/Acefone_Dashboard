"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useState } from "react";
import { LANDING } from "@/lib/dashboard/features";
import { NAV } from "@/lib/dashboard/nav";
import { Icon } from "./icons";

/** The chosen dates follow the reader from page to page. */
function useKeptQuery(): string {
  const params = useSearchParams();
  const kept = new URLSearchParams();
  for (const name of ["range", "from", "to"]) {
    const value = params.get(name);
    if (value) kept.set(name, value);
  }
  const text = kept.toString();
  return text ? `?${text}` : "";
}

function NavLink({ href, title, onNavigate }: { href: string; title: string; onNavigate: () => void }) {
  const active = usePathname() === href;
  const query = useKeptQuery();
  const dated = !href.startsWith("/reports") && href !== "/settings";
  return (
    <Link
      href={`${href}${dated ? query : ""}`}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`block rounded-lg py-[7px] pr-2 pl-9 text-[13.5px] whitespace-nowrap transition-colors duration-150 ${active ? "bg-brand font-medium text-white" : "text-body hover:bg-tint hover:text-brand"}`}
    >
      {title}
    </Link>
  );
}

function Sidebar({ slim, expand, onNavigate }: { slim: boolean; expand: () => void; onNavigate: () => void }) {
  const path = usePathname();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Dashboard pages" className="space-y-2">
      {NAV.map((group) => {
        const active = group.href === path || group.items.some((item) => item.href === path);
        const open = !slim && !closed[group.title];
        const row = `flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-semibold whitespace-nowrap transition-colors duration-150 hover:bg-tint ${active ? "text-brand" : "text-ink"}`;
        const name = <span className={`flex-1 transition-opacity duration-150 ${slim ? "opacity-0" : ""}`}>{group.title}</span>;
        if (group.href) {
          return (
            <Link key={group.title} href={group.href} title={slim ? group.title : undefined} onClick={onNavigate} aria-current={active ? "page" : undefined} className={row}>
              <Icon name={group.icon} className="shrink-0" />
              {name}
            </Link>
          );
        }
        return (
          <div key={group.title}>
            <button
              type="button"
              title={slim ? group.title : undefined}
              aria-expanded={open}
              onClick={() => {
                if (slim) expand();
                setClosed((c) => ({ ...c, [group.title]: slim ? false : open }));
              }}
              className={`${row} ${slim && active ? "bg-tint" : ""}`}
            >
              <Icon name={group.icon} className="shrink-0" />
              {name}
              <Icon name="chevron" size={13} className={`shrink-0 text-muted transition-[transform,opacity] duration-200 ${open ? "rotate-180" : ""} ${slim ? "opacity-0" : ""}`} />
            </button>
            <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0"}`} inert={!open}>
              <div className="overflow-hidden">
                <div className="space-y-px pt-0.5">
                  {group.items.map((item) => (
                    <Suspense key={item.href} fallback={<span className="block py-[7px] pl-9 text-[13.5px]">{item.title}</span>}>
                      <NavLink {...item} onNavigate={onNavigate} />
                    </Suspense>
                  ))}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function Logo({ slim = false }: { slim?: boolean }) {
  return (
    // Collapsed, the box narrows to the symbol at the left of the same logo file.
    <Link href={LANDING} aria-label="Acefone, go to Search Metrics" className={`block h-10 overflow-hidden rounded transition-[width] duration-200 ease-out ${slim ? "w-[31px]" : "w-[136px]"}`}>
      <Image src="/brand/acefone.svg" alt="Acefone" width={136} height={40} priority unoptimized className="h-10 w-[136px] max-w-none" />
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [slim, setSlim] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const narrow = slim && !drawer;
  return (
    <div className="lg:flex">
      <div className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white px-4 lg:hidden">
        <button type="button" className="rounded-lg p-1.5 text-ink hover:bg-tint" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          <Icon name="menu" size={20} />
        </button>
        <Logo />
      </div>
      <button
        type="button"
        aria-label="Close navigation"
        inert={!drawer}
        className={`fixed inset-0 z-30 bg-ink/40 transition-opacity duration-200 lg:hidden ${drawer ? "" : "pointer-events-none opacity-0"}`}
        onClick={() => setDrawer(false)}
      />
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-line bg-white px-3 py-4 transition-[width,transform,visibility] duration-200 ease-out lg:visible lg:sticky lg:top-0 lg:translate-x-0 ${drawer ? "" : "invisible -translate-x-full"} ${narrow ? "w-[62px]" : "w-[232px]"}`}
      >
        <div className="mb-5 px-0.5">
          <Logo slim={narrow} />
        </div>
        <Suspense>
          <Sidebar slim={narrow} expand={() => setSlim(false)} onNavigate={() => setDrawer(false)} />
        </Suspense>
        <button
          type="button"
          className="mt-auto hidden h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] whitespace-nowrap text-muted transition-colors duration-150 hover:bg-tint hover:text-ink lg:flex"
          aria-label={slim ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => setSlim(!slim)}
        >
          <Icon name="panel" className={`shrink-0 transition-transform duration-200 ${slim ? "rotate-180" : ""}`} />
          <span className={`transition-opacity duration-150 ${slim ? "opacity-0" : ""}`}>Collapse</span>
        </button>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-7">
        <div className="mx-auto max-w-[1280px]">{children}</div>
      </main>
    </div>
  );
}
