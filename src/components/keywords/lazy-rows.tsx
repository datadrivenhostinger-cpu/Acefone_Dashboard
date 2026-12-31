"use client";

import { type ReactNode, useEffect, useState } from "react";
import type { KeywordRow } from "@/lib/dashboard/keyword-rows";

/** Loads the rows once `active`, with a placeholder while waiting and a way to try again. */
export function LazyRows({ load, active = true, children }: { load: () => Promise<KeywordRow[]>; active?: boolean; children: (rows: KeywordRow[]) => ReactNode }) {
  const [state, setState] = useState<{ load: unknown; rows?: KeywordRow[]; failed?: boolean }>({ load });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let current = true;
    load().then(
      (rows) => current && setState({ load, rows }),
      () => current && setState({ load, failed: true }),
    );
    return () => {
      current = false;
    };
  }, [active, load, attempt]);
  // Rows fetched for other dates are never shown under the new ones.
  const now = state.load === load ? state : { load };
  if (now.rows) return children(now.rows);
  if (now.failed) {
    return (
      <div role="alert" className="py-8 text-center text-muted">
        <p className="mb-3">The keywords could not be loaded.</p>
        <button
          type="button"
          className="control"
          onClick={() => {
            setState({ load });
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading keywords
      </span>
      <div aria-hidden="true" className="skeleton space-y-2">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-8 rounded-md bg-canvas" />
        ))}
      </div>
    </div>
  );
}
