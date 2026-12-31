"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ExportSheet } from "@/lib/dashboard/export";
import { FEATURES } from "@/lib/dashboard/features";

type Source = () => ExportSheet;
type Downloads = {
  /** Report, source, geography, period and definitions for every file from this page. */
  about: [string, string][];
  register: (id: string, name: string, source: Source) => () => void;
  tables: { id: string; name: string }[];
  save: (kind: "csv" | "xlsx", id?: string) => Promise<void>;
};
const Context = createContext<Downloads | null>(null);

function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Collects the tables on a page so they can be saved one at a time or together. */
export function DownloadProvider({ about, file, children }: { about: [string, string][]; file: string[]; children: ReactNode }) {
  const sources = useRef(new Map<string, Source>());
  const [tables, setTables] = useState<{ id: string; name: string }[]>([]);
  const register = useCallback((id: string, name: string, source: Source) => {
    sources.current.set(id, source);
    setTables((list) => [...list.filter((t) => t.id !== id), { id, name }]);
    return () => {
      sources.current.delete(id);
      setTables((list) => list.filter((t) => t.id !== id));
    };
  }, []);
  const value = useMemo<Downloads>(
    () => ({
      about,
      register,
      tables,
      async save(kind, id) {
        // Loaded on demand, so pages stay light while exports are switched off.
        const { fileName, toCsv, toXlsx } = await import("@/lib/dashboard/export");
        const ids = id ? [id] : tables.map((t) => t.id);
        const sheets = ids.map((key) => sources.current.get(key)!());
        if (sheets.length === 0) return;
        const name = fileName(...file, ...(id ? [sheets[0].name] : []));
        if (kind === "csv") saveFile(`${name}.csv`, toCsv(sheets[0]), "text/csv;charset=utf-8");
        else {
          const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
          saveFile(`${name}.xlsx`, toXlsx(sheets) as BlobPart, type);
        }
      },
    }),
    [about, file, register, tables],
  );
  return <Context value={value}>{children}</Context>;
}

export function useDownloads(): Downloads {
  const value = useContext(Context);
  if (!value) throw new Error("useDownloads needs a DownloadProvider.");
  return value;
}

/** Registers a table for export. `build` always reads the latest filters and sorting. */
export function useExport(id: string, name: string, build: () => Omit<ExportSheet, "name" | "about"> & { about?: [string, string][] }) {
  const { register, about } = useDownloads();
  const latest = useRef<Source>(null);
  useEffect(() => {
    latest.current = () => {
      const { about: extra = [], ...sheet } = build();
      const own = new Set(extra.map(([key]) => key));
      return { name, about: [["Table", name], ...about.filter(([key]) => !own.has(key)), ...extra], ...sheet };
    };
  });
  useEffect(() => (FEATURES.exports ? register(id, name, () => latest.current!()) : undefined), [id, name, register]);
}
