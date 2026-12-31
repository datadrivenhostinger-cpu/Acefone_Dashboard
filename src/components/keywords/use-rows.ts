"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { loadKeywordRows } from "@/app/actions";
import type { KeywordRow, RowsRequest } from "@/lib/dashboard/keyword-rows";
import { LruCache } from "@/lib/dashboard/lru";

/** Lists already fetched in this tab. The key holds the data version, category and both periods. */
const kept = new LruCache<Promise<KeywordRow[] | null>>(8);

/** The full keyword list behind a page, fetched once when the first drawer or table needs it. */
export function useKeywordRows(request: RowsRequest) {
  const router = useRouter();
  const key = JSON.stringify(request);
  return useCallback(async (): Promise<KeywordRow[]> => {
    const rows = await kept.get(key, () => loadKeywordRows(JSON.parse(key) as RowsRequest));
    if (rows) return rows;
    // Newer data was published while this page was open. Showing its rows beside old counts would mislead.
    router.refresh();
    throw new Error("Newer data is available. The page is reloading.");
  }, [key, router]);
}
