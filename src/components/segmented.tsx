"use client";

/** A small set of choices with one always selected. The marker slides to the new choice. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  const at = options.findIndex((o) => o.value === value);
  return (
    <div role="group" aria-label={label} className="relative inline-grid h-9 auto-cols-fr grid-flow-col rounded-lg bg-[#e8edf7] p-1 text-[13px]">
      <span aria-hidden="true" className="absolute inset-y-1 left-1 rounded-md bg-white shadow-sm transition-transform duration-200 ease-out" style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${at * 100}%)` }} />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative rounded-md px-3 font-medium whitespace-nowrap transition-colors duration-150 ${o.value === value ? "text-brand" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
